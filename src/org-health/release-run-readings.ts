/**
 * The release runs of `release.yml` on `main` as GitHub answers them, with the failed run's jobs, its first error line and the pending changesets
 * the release readings and their incidents are made from. Each read answers `null` when GitHub refused it, and never throws.
 */
import { attempt } from "../lib/attempt.ts";
import { firstErrorLine, type FirstError } from "../lib/first-error-line.ts";
import { rows } from "../plugins/rows.ts";
import { jobLogOf } from "../ticket-port/release-incidents.ts";
import { MAX_NAMED } from "./thresholds.ts";

/** How many of the newest `release.yml` runs on `main` the release read looks at: the `status` runs it skips on every commit crowd the list, so the window is wide. */
const RELEASE_RUN_WINDOW = 30;
const RELEASE_JOBS_WINDOW = 100;
/** The job that publishes. A publishing run's jobs are named `release / <job>` (run 38332090768: `release / publish`, see {@link releaseJobPublished}). */
const RELEASE_PUBLISH_JOB = "release / publish";
/**
 * A run that says whether a release happened: any failure, and a success that PUBLISHED. A push to `main` publishes when it concludes success. A dispatch on `main` publishes only when its
 * `release / publish` job did (a dispatch carrying `action-tag-version` is the promote-only run, whose `release / publish` job is skipped by its `needs`). A `status` run's success is a promotion, never a release,
 * so it neither clears a streak nor joins one (a11ign/agent-org#1273: it cleared a streak of two on 2026-10-12). `cancelled`, `skipped`, `neutral` and a run still going say nothing (#4001).
 * @param r the run to judge
 */
const isVerdict = (r: ReleaseRun): boolean => r.conclusion === "failure" || (r.conclusion === "success" && (r.event === "push" || (r.event === "workflow_dispatch" && r.published === true)));

/**
 * `published` is set only on a `workflow_dispatch` that concluded success: whether its `release / publish` job did too (see {@link isVerdict}). Absent on every other run.
 */
export type ReleaseRun = { id: number, event: string, status: string, conclusion: string | null, sha: string, createdAt: string, updatedAt: string, url: string, published?: boolean };
export type FailedJob = { id?: number, name: string, steps: string[] };
/**
 * `jobs` and `pending` are read only when the newest verdict is a failure; `null` is a read that was refused
 */
export type ReleaseRuns = { runs: ReleaseRun[], jobs?: FailedJob[] | null, pending?: string[] | null };

export function failedJobsText(jobs: FailedJob[] | null | undefined): string {
  if (!jobs) return "the failing job could not be read (read the run)";
  if (jobs.length === 0) return "no job of it reports failure (read the run)";
  const named = jobs.slice(0, MAX_NAMED).map(({ name, steps }) => `job \`${name}\`${steps.length > 0 ? ` (step ${steps.map((s) => `"${s}"`).join(", ")})` : ""}`);
  return `${named.join("; ")}${jobs.length > MAX_NAMED ? `; and ${jobs.length - MAX_NAMED} more` : ""}`;
}

export function pendingText(pending: string[] | null | undefined): string {
  if (!pending) return "the pending changesets could not be read";
  if (pending.length === 0) return "no changeset is pending in .changeset/";
  return `${pending.length} changeset(s) pending in .changeset/: ${pending.slice(0, MAX_NAMED).join(", ")}${pending.length > MAX_NAMED ? ", ..." : ""}`;
}


/** One repository's release read: its runs (`null` is a refused list) and, while the newest verdict is a failure, the failed job's first error line. */
export type ReleaseFailureRead = { repo: string, runs: ReleaseRuns | null, firstError?: FirstError };
/**
 * THE FACT FOR `releaseFailureReadings`: each repository's `release.yml` runs, and, only for one whose newest verdict is a failure, the failed job's log (ONE MORE CALL beside the jobs and
 * `.changeset/` reads `readReleaseRuns` already makes). `known` is a repository's runs the tick already read (the project's, kept for the canary), so it is not asked twice. NEVER THROWS.
 * @param run runs `gh` with its arguments and answers its output
 * @param repos the repositories the org releases
 * @param given the runs already read, kept for the canary
 * @param given.known each repository's runs the tick already read, `null` for a refused list
 */
export function readReleaseFailures(run: (args: string[]) => string, repos: readonly string[], { known = {} }: { known?: Record<string, ReleaseRuns | null | undefined> } = {}): ReleaseFailureRead[] {
  return repos.map((repo) => {
    const prior = known[repo];
    const runs = prior !== undefined ? prior : readReleaseRuns(run, repo);
    if (runs === null || newestReleaseVerdict(runs.runs)?.conclusion !== "failure") return { repo, runs };
    return { repo, runs, firstError: runs.jobs ? readFirstError(run, repo, runs.jobs[0]) : { unread: "the failed job could not be read" } };
  });
}

/**
 * @param runs the runs to judge
 * @returns the newest run that says whether a release happened (see {@link isVerdict}): the one that says whether the last release happened
 */
export function newestReleaseVerdict(runs: ReleaseRun[]): ReleaseRun | undefined {
  return [...runs].filter(isVerdict).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
}

/**
 * The first error line of a failed job, read from its log: `firstErrorLine` strips the colour codes the log carries.
 * @param run runs `gh` with its arguments and answers its output
 * @param repo the repository the job ran in, as `owner/name`
 * @param job the failed job, `undefined` when none was read
 */
function readFirstError(run: (args: string[]) => string, repo: string, job: FailedJob | undefined): FirstError {
  if (job?.id === undefined) return { unread: "the failed job's id was not read" };
  const id = job.id;
  const found = attempt(() => firstErrorLine(jobLogOf(repo, id, run)));
  return found.ok ? found.value : { unread: "the failed job's log could not be read" };
}

/**
 * THE FACT FOR `releaseFailedReading`: ONE REST CALL on the core pool for the newest `release.yml` runs on `main`, and, only while the newest verdict is a failure, TWO MORE
 * (that run's jobs, and `.changeset/` on `main`). `null` is a refused or unparseable list, a stated unknown and never "no failure". NEVER THROWS.
 * @param run runs `gh` with its arguments and answers its output
 * @param repo the repository whose release runs are read, as `owner/name`
 */
export function readReleaseRuns(run: (args: string[]) => string, repo: string): ReleaseRuns | null {
  const runs: ReleaseRun[] | null = tryJson(() => rows().releaseRunsOf({ repo, window: RELEASE_RUN_WINDOW, run }));
  if (!Array.isArray(runs)) return null;
  for (const r of runs) if (r.event === "workflow_dispatch" && r.conclusion === "success") r.published = releaseJobPublished(run, repo, r.id);
  const verdict = newestReleaseVerdict(runs);
  if (verdict?.conclusion !== "failure") return { runs };
  const jobs = releaseJobsOf({ run, repo, id: verdict.id, shape: "failed" });
  const files = tryJson(() => rows().changesetNamesOf({ repo, run }));
  return { runs, jobs: Array.isArray(jobs) ? jobs : null,
    pending: Array.isArray(files) ? files.filter((name) => name.endsWith(".md") && name !== "README.md") : null };
}

/**
 * @param read the read to try, which answers text that is JSON
 * @returns what the read answers, or `null` for a refusal or an answer that is not JSON: a stated gap for the caller, never an empty answer
 */
function tryJson(read: () => unknown): any {
  try {
    return read();
  } catch {
    return null;
  }
}

/**
 * @param given the run and the `gh` reader that answers its output
 * @param given.run runs `gh` with its arguments and answers its output
 * @param given.repo the repository the run is in, as `owner/name`
 * @param given.id the run's id
 * @param given.shape which fields `jq` keeps: `named` for each job's name and conclusion, `failed` for the failing jobs and their steps
 * @returns the jobs of one run as `jq` shapes them: the one read of a run's jobs, so the `gh` call site is counted once (agent-org#1273, gh-call-baseline). `null` for a refusal or text that is not JSON.
 */
function releaseJobsOf({ run, repo, id, shape }: { run: (args: string[]) => string; repo: string; id: number; shape: "named" | "failed"; }): any {
  return tryJson(() => rows().releaseJobsOf({ repo, runId: id, window: RELEASE_JOBS_WINDOW, shape, run }));
}

/**
 * @returns whether the run's publishing job concluded success: the one answer that tells a publishing dispatch from a promote-only one. A refused read is `false`, which neither clears nor trips.
 * The job is `release / publish`, not `release`: a called workflow's jobs are named `<caller job> / <job>`, so no job of a publishing run is named exactly `release`
 * (a11ign/agent-org#1298: that name matched nothing, so every dispatch read as promote-only and a release that shipped still read as failing).
 * @param run runs `gh` with its arguments and answers its output
 * @param repo the repository the run is in, as `owner/name`
 * @param id the run's id
 */
function releaseJobPublished(run: (args: string[]) => string, repo: string, id: number): boolean {
  const jobs = releaseJobsOf({ run, repo, id, shape: "named" });
  return Array.isArray(jobs) && jobs.some((job) => job.name === RELEASE_PUBLISH_JOB && job.conclusion === "success");
}

export const firstErrorText = (error: FirstError | undefined): string => (error === undefined ? "its first error line was not read" : "line" in error ? `its first error line: "${error.line}"` : `its first error line is not quoted (${error.unread})`);

/**
 * THE FAILED RELEASES IN A ROW on one repository, newest first: the verdict runs back to the newest success. A cancelled, skipped, neutral or unfinished run neither joins the streak nor breaks it.
 * `ended` is whether a success closed it: false is a window with no success in it, so the streak is a floor.
 * @param runs the repository's release runs, in any order
 */
export function failureStreak(runs: ReleaseRun[]): { failures: ReleaseRun[]; ended: boolean } {
  const verdicts = runs.filter(isVerdict).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const failures = [];
  for (const verdict of verdicts) {
    if (verdict.conclusion !== "failure") return { failures, ended: true };
    failures.push(verdict);
  }
  return { failures, ended: false };
}
