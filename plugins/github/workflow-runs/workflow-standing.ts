/**
 * How one workflow stands on a repository's default branch (code host contract 4.16, HEY-303), which the board reads to list a failed release. Read through the plugin's own `gh`: the repository for its default branch, one page of the
 * workflow's runs on that branch, and, only when the workflow stands failed, the jobs of the newest failed run.
 *
 * Null is "could not ask": a repository `gh` cannot read (its 404 included, so a lost access is never read as "no such workflow"), a refused read and an answer of another shape. `none` is GitHub's 404 for the workflow of a repository it does read,
 * and a page with no run that says how the workflow stands. Null too while a re-run newer than the run that says is unsettled, unless that run failed. A run a pull request started never says: a fork's branch can have the default branch's name, which the `branch` filter matches.
 */
import type { WorkflowStanding } from "../../../src/plugins/contracts/code-host.ts";
import { GhFailure } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import { FAILED, failedJobsIn, jobsArguments } from "../merge-flow/merge-queue.ts";

/** The most runs GitHub answers in one page, which is all that is read. */
const PER_PAGE = 100;
/** What GitHub prints for an answer of 404. */
const NOT_FOUND = /\(HTTP 404\)/;
/** The events whose success is a release: a success of any other event is not known to have released. */
const RELEASING: ReadonlySet<string> = new Set(["push", "workflow_dispatch"]);

/** One run of the workflow as far as its standing is read from it. */
type Run = Readonly<{ id: number; html_url: string; event: string; conclusion: unknown; created_at: string; run_attempt?: unknown }>;

/** How `workflow` (a file name) of `repository` (`owner/name`) stands on its default branch, read through `gh`, or null for "could not ask". */
export async function readWorkflowStanding(repository: string, workflow: string, gh: AsyncGh): Promise<WorkflowStanding | null> {
  try {
    const branch: unknown = JSON.parse(await gh(["api", `repos/${repository}`])).default_branch;
    return typeof branch === "string" ? await standingOn({ repository, workflow, branch }, gh) : null;
  } catch {
    return null;
  }
}

/** The workflow, by its file name, of a repository (`owner/name`), on the branch its standing is read on. */
type WorkflowOnBranch = Readonly<{ repository: string; workflow: string; branch: string }>;

/** The standing of the workflow `on` names, read through `gh`. THROWS what `gh` throws but a 404 for the runs, and a parse error. */
async function standingOn(on: WorkflowOnBranch, gh: AsyncGh): Promise<WorkflowStanding | null> {
  const text = await runsTextOf(on, gh);
  if (text === null) return { kind: "none" };
  const listed: unknown = JSON.parse(text).workflow_runs;
  if (!Array.isArray(listed) || !listed.every(isRun)) return null;
  return standingOf(listed, async (run) => failedJobsIn(on.repository, run, await gh(jobsArguments(on.repository, run.id))));
}

/** One page of the runs of `workflow` of `repository` on `branch`, as `gh` printed it, or null for GitHub's 404: the repository has no such workflow. THROWS any other failure of `gh`. */
async function runsTextOf({ repository, workflow, branch }: WorkflowOnBranch, gh: AsyncGh): Promise<string | null> {
  try {
    return await gh(["api", `repos/${repository}/actions/workflows/${encodeURIComponent(workflow)}/runs?branch=${encodeURIComponent(branch)}&per_page=${PER_PAGE}`]);
  } catch (error) {
    if (error instanceof GhFailure && NOT_FOUND.test(error.stderr)) return null;
    throw error;
  }
}

/**
 * The standing the `listed` runs make, newest first, with the failed jobs of the newest that says read by `jobsOf` when it failed. Null when it did not fail and a newer run's re-run has not concluded: a re-run takes its run's conclusion
 * away, so an older green run would clear a failure that no release has yet put right.
 */
async function standingOf(listed: readonly Run[], jobsOf: (run: Run) => Promise<Extract<WorkflowStanding, { kind: "failed" }>["jobs"]>): Promise<WorkflowStanding | null> {
  const deciding = listed.filter(isDeciding);
  const [newest] = deciding;
  if (newest !== undefined && FAILED.has(newest.conclusion)) return failedStanding(deciding, await jobsOf(newest));
  const newer = newest === undefined ? listed : listed.slice(0, listed.indexOf(newest));
  if (newer.some(isUnsettledRerun)) return null;
  return newest === undefined ? { kind: "none" } : { kind: "green", runId: newest.id };
}

/** The standing of the `deciding` runs, newest first and the newest a failure, whose newest failed `jobs` are these. PURE. */
function failedStanding(deciding: readonly Run[], jobs: Extract<WorkflowStanding, { kind: "failed" }>["jobs"]): WorkflowStanding {
  const [newest] = deciding;
  const green = deciding.findIndex((run) => !FAILED.has(run.conclusion));
  const failures = green === -1 ? deciding : deciding.slice(0, green);
  return { kind: "failed", runId: newest.id, runUrl: newest.html_url, since: Date.parse(failures[failures.length - 1].created_at), streak: failures.length, jobs };
}

/** Whether a run is a re-run, by its `attempt` number, that is still going or was cancelled, of a run no pull request started (its `event`), by its `conclusion`. PURE. */
const isUnsettledRerun = ({ event, conclusion, run_attempt: attempt }: Run): boolean =>
  Number(attempt) > 1 && !event.startsWith("pull_request") && (conclusion === null || conclusion === "cancelled");

/** Whether a run says how its workflow stands, by its `event` and `conclusion`: a failure of a run no pull request started, or a success that released. PURE. */
const isDeciding = ({ event, conclusion }: Run): boolean => (FAILED.has(conclusion) ? !event.startsWith("pull_request") : conclusion === "success" && RELEASING.has(event));

/** Whether `run`, one run of GitHub's answer, has every field the standing reads. PURE. */
function isRun(run: unknown): run is Run {
  const { id, html_url: url, event, created_at: created } = (run ?? {}) as Record<string, unknown>;
  return Number.isInteger(id) && typeof url === "string" && typeof event === "string" && typeof created === "string" && !Number.isNaN(Date.parse(created));
}
