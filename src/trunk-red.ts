// @ts-check
/**
 * A red `main` must wake a fixer without anyone looking, so `readTrunkRed` runs once per `work-gate.ts` tick, never on a cron or a retry loop.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stateEntryPath } from "./host-config.ts";
import { summarizeTestLog, testIdentity } from "./parent-recheck-summary.ts";
import { READY_LABEL } from "./claims/claim-labels.ts";
import { REPO } from "./project-identity.ts";
import { subjectRef } from "./review/review-attribution.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";
import { LANE_PREFIX, SESSION_PREFIX } from "./project-vocabulary.ts";

/** The workflow whose newest run on `main` says whether `main` is red. */
export const TRUNK_WORKFLOW = "trunk.yml";

/**
 * The job that re-runs the failing suite AT THE PARENT and records what it found, and the annotation title
 * it records under. THE GATE READS BOTH BY NAME, so `trunk.yml` and this file are one contract: the
 * workflow test pins that the job and the title it writes are these two strings.
 */
export const RECHECK_JOB = "trunkRecheck";
export const RECHECK_ANNOTATION_TITLE = "trunk-recheck";

/** `trunkBuildTest` is a reusable-workflow call, so GitHub names its inner job `<caller> / <callee>`. */
const BUILD_TEST_JOB = "trunkBuildTest / run";

/**
 * WHAT TO READ TO KNOW WHETHER A REPOSITORY'S `main` IS RED (#3079). `recheckJob` is `null` where no workflow re-runs the suite at the parent.
 * `eventFilters` are the `event=<name>` filters asked for, one call each, and `[]` asks for none (the primary's `trunk.yml` runs on `main` only). `crossRepoLeg`
 * says a red `cross-repo` job counts as red `main` although the run reads `success` (agent-org#539).
 */
export type TrunkSource = { repo: string, repoKey: string, workflow: string, testJob: string, recheckJob: string | null, eventFilters: readonly string[],
  crossRepoLeg: boolean };

/** The primary project's: `trunk.yml` in `REPO`, read exactly as it always was. */
export const PRIMARY_TRUNK = Object.freeze({ repo: REPO, repoKey: "", workflow: TRUNK_WORKFLOW, testJob: BUILD_TEST_JOB,
  recheckJob: RECHECK_JOB, eventFilters: Object.freeze([]), crossRepoLeg: false });

/**
 * `push` is the merge itself and `schedule` the nightly (`pull_request` and `merge_group` say nothing about `main`).
 * The nightly runs with no commit, and reads red when the tool it tests moves.
 */
const CODE_REPOSITORY_EVENT_FILTERS: readonly string[] = Object.freeze(["event=push", "event=schedule"]);

/**
 * The `cross-repo` leg of a matrix, by the name GitHub gives its job: `cross-repo`, `checks (cross-repo)` or `ci / cross-repo`, and not
 * `cross-repo-copies`. The leg's name is the matrix value (`scripts/cross-repo-tests.ts` of the lab says which tests it holds).
 * `ci.yml` marks this leg `continue-on-error`, so the run reads success while the leg is red, and only the leg's own job says so.
 */
const CROSS_REPO_LEG = /(^|[\s(/])cross-repo\)?$/;

/**
 * A declared code repository's: its `ci.yml`, whose one job `gate` is the required check and runs the suite. A repository declared with no
 * `ci.yml` answers 404, which is a refused read (`undefined`, nothing emitted) and never a red.
 * @param repoKey the key the repository is declared under
 * @param repo the repository's owner and name
 * @returns the source the repository's trunk is read from
 */
export function trunkOfCodeRepository(repoKey: string, repo: string): TrunkSource {
  return { repo, repoKey, workflow: "ci.yml", testJob: "gate", recheckJob: null, eventFilters: CODE_REPOSITORY_EVENT_FILTERS, crossRepoLeg: true };
}

/** The most parent failures the recheck records: an annotation is bounded, and a parent this broken is named by its first few. */
export const MAX_RECORDED_PARENT_FAILURES = 30;

/**
 * Runs `gh` with its stderr captured. A refusal that is not a 404 still writes what `gh` said; the 404 is the caller's to say, once.
 * @param args the arguments `gh` is run with
 */
const defaultRun: RowsRun = (args) => {
  try {
    return rows().runnerWith({ maxBuffer: 32 * 1024 * 1024, echo: false })(args);
  } catch (error: any) {
    if (refusalStatus(error) !== 404 && error?.stderr) process.stderr.write(String(error.stderr));
    throw error;
  }
};

/**
 * The HTTP status `gh` printed (`gh: Not Found (HTTP 404)`) on the error it threw, or `null` when it printed none (a timeout, a missing binary, a fixture's bare `Error`).
 * @param error the error the runner threw
 */
function refusalStatus(error: any): number | null {
  const found = /\(HTTP (\d{3})\)/.exec(`${error?.stderr ?? ""}\n${error?.message ?? ""}`);
  return found ? Number(found[1]) : null;
}

/** How long a repository found to have NO such workflow is not asked again, and how often it is said. */
export const NO_WORKFLOW_RECHECK_EVERY_MS = 86_400_000;

/** What a source's marker file holds: `present` once its runs read answered 200 (the workflow exists), `absent` once it answered 404, and when. */
type WorkflowMarker = { state: "present" | "absent", at: number };

/** Where the markers live, and the seams a test moves: the state directory, the clock and the line's destination. */
export type TrunkReadOptions = { stateDir?: string, now?: number, report?: (line: string) => void };

/**
 * The policy as data, so a test can pin it: while a fix is in flight, other pull requests keep merging.
 * A freeze would need the merge queue's and branch protection's admin surfaces, which a session must not edit; a red main already stops the merges that would make it worse, because the queue tests each one with the full gate.
 * `trunkGate` still refuses a merge that silently undoes work, red or not.
 * The fix goes first by the order, not by the queue; jumping it past the merge queue is not built, because only a live queue can verify that and a misfire costs more than the wait it saves.
 */
export const RED_TRUNK_POLICY = Object.freeze({
  othersKeepMerging: true,
  fixOrderIsFirst: true,
  fixPrJumpsQueue: false,
});

/**
 * The one order a red `main` produces -- or `[]` when it is not red. The order fixes forward and never reverts, and it is never withheld for being inherited.
 * @param red `null` or omitted when `main` is not red (or was not read)
 */
export function trunkRedOrders(red: ReturnType<typeof readTrunkRed> | undefined): {
    session: string; fallback?: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  if (!red) return [];
  const sha8 = red.sha.slice(0, 8);
  const attribution = attributionOf({ recheck: red.recheck, pushFailingTests: red.failingTests,
    parentFailingTests: red.parentFailingTests });
  const { session, fallback } = addressee(red, attribution);
  const subject = subjectOf(red, sha8);
  const merged = red.originPr ? `#${red.originPr.number} ("${red.originPr.title}")` : `\`${sha8}\` (no pull request could be identified)`;
  const tests = red.failingTests === null
    ? "no failing test could be named from the log -- read the run"
    : red.failingTests.map((n) => `\`${n}\``).join("; ");
  const keyed = isKeyed(red);
  return [{
    session,
    ...(fallback === undefined ? {} : { fallback }),
    cause: "trunk-red",
    subject,
    discriminator: sha8,
    prompt: `**MAIN IS RED${keyed ? ` IN \`${red.repo}\`` : ""}. FIX FORWARD -- DO NOT REVERT.** This is the top of every queue: put down what you are doing.\n`
      + `${red.event === "schedule" ? "The newest merge" : "The merge"} is ${merged}, at \`${sha8}\`. The failing job(s): ${red.failedJobs.map((j) => `\`${j}\``).join(", ") || "not readable"}.\n`
      + `The failing test(s): ${tests}.\n`
      + `The run: ${red.url}\n`
      + (red.leg === undefined ? "" : legParagraph(red.leg))
      + (red.event === "schedule" ? NIGHTLY_PARAGRAPH : "")
      + `${keyed ? NO_RECHECK_PARAGRAPH : attributionParagraph(attribution)}\n`
      + RULING_PARAGRAPH
      + (keyed ? ROUTED_INSTRUCTIONS : OWN_INSTRUCTIONS),
    causeKey: `${session}/trunk-red/${subject}/${sha8}`,
  }];
}

/**
 * WHOSE FAILURE IS IT -- three answers, because folding the third into either of the others is what made the old revert wrong.
 *
 * `own`: the parent PASSES the suite now (or only the silent-undo guard failed, a question about THIS
 * merge's own two parents), or it fails something DISJOINT from what this merge failed.
 * `inherited`: the parent fails the SAME test now, on a tree this merge did not touch -- the world's
 * failure (a wall-clock assertion, an outage, a dependency that moved), or one already on `main`.
 * `unknown`: the re-check could not run, or could not name the tests on one side. The order is still sent.
 *
 * An inherited failure and a stale parent reading both happen, and neither is a reason to stay silent: attribution decides who is told and what they are told, and never blames a merge for a failure it did not cause.
 * @param given the re-check's answer and the failing tests on each side
 * @param given.recheck the re-check's answer
 * @param given.pushFailingTests the tests the merge's run failed, or null when they could not be named
 * @param given.parentFailingTests the tests the parent fails now, or null when they could not be named
 */
export function attributionOf({ recheck, pushFailingTests, parentFailingTests }: {
        recheck: "pass" | "fail" | "unknown"; pushFailingTests: string[] | null;
        parentFailingTests: string[] | null;
    }): { kind: "own" | "inherited" | "unknown"; shared: string[]; } {
  if (recheck === "pass") return { kind: "own", shared: [] };
  if (recheck === "unknown" || pushFailingTests === null || parentFailingTests === null) {
    return { kind: "unknown", shared: [] };
  }
  const shared = pushFailingTests.filter((name) => parentFailingTests.includes(name));
  return { kind: shared.length === 0 ? "own" : "inherited", shared };
}

function attributionParagraph(attribution: ReturnType<typeof attributionOf>) {
  if (attribution.kind === "own") {
    return "THE RE-CHECK SAYS THIS MERGE'S OWN: the parent does not fail this now (or fails only tests this merge "
      + "did not, or only the silent-undo guard failed, which asks about this merge's own two parents) -- so the "
      + "failure arrived with it.";
  }
  if (attribution.kind === "inherited") {
    return "THE RE-CHECK SAYS INHERITED: the parent fails the SAME test now "
      + `(${attribution.shared.map((n) => `\`${n}\``).join("; ")}), on a tree this merge did not touch -- so nothing `
      + "about it is this merge's own. It is the world's or an earlier merge's, and it still has to be fixed.";
  }
  return "THE RE-CHECK COULD NOT SAY whether it is this merge's own (it did not run, or could not name the tests on "
    + "one side). Treat it as this merge's until you have read the run and shown otherwise.";
}

/**
 * Everything the order needs, read from GitHub -- or `null` when `main` was READ and is not red, or `undefined` when
 * the question could not be answered. A refused read reports nothing, which is what the gate does for every lane it cannot read, and the tick's PARTIAL exit is unchanged by it.
 * The two empty answers are not one: the order is the same for both, but the failure ledger ends a standing red on `null` and must not on `undefined`, so an API blip is never counted as a green.
 * A 404 on the runs read means the repository has no such workflow, so it reads `null`, unless a marker says it had one, when it is `undefined`.
 * `undefined` is also a refused runs read, and a run list with no completed verdict run among its newest (all in flight or cancelled, which says nothing about `main`), and a green run whose jobs could not be read.
 * The primary makes one runs call while its `main` is healthy, and the four that follow only for a red one (three where there is no re-check job). A refused one degrades that fact to `null` or `unknown`, and the order is still sent, because a red `main` with an unnamed test is still a red `main`.
 * A declared code repository makes one runs call per filter in `source.eventFilters`, and reads its newest verdict run's jobs even when green, because a `continue-on-error` leg reads red only there. Every runs read must answer, or the whole read is refused: a nightly read without the push after it would report a red that is already fixed.
 * A repository found to have no such workflow is not asked again for a day, because the call can never succeed.
 * @param run how `gh` is run
 * @param source the repository read; omitted for the primary project, whose calls are then exactly what they were
 * @param options where the markers live, and the clock and the line's destination
 */
export function readTrunkRed(run: RowsRun = defaultRun, source: TrunkSource = PRIMARY_TRUNK, options: TrunkReadOptions = {}): {
    runId: number; url: string; sha: string; failedJobs: string[]; failingTests: string[] | null;
    recheck: "pass" | "fail" | "unknown"; parentFailingTests: string[] | null;
    originPr: { number: number; title: string; session: string | null; } | null;
    repo?: string; repoKey?: string; event?: string; leg?: string;
} | null | undefined {
  const { repo } = source;
  const { now = Date.now(), report = (line) => process.stderr.write(`${line}\n`) } = options;
  const markerPath = markerPathOf(source, options.stateDir);
  const marker = readMarker(markerPath);
  if (marker?.state === "absent" && now - marker.at < NO_WORKFLOW_RECHECK_EVERY_MS) return null;
  const lists = readRunLists(run, source, repo);
  if ("error" in lists) return refusalStatus(lists.error) === 404 ? noSuchWorkflow(source, marker, { markerPath, now, report }) : undefined;
  const newest = newestAfterRuns(lists.answers, { marker, markerPath, now, report });
  if (newest === null) return undefined;
  const runRed = newest.conclusion === "failure";
  if (!runRed && !source.crossRepoLeg) return null;
  return factsOfNewestRun({ run, source, repo, newest, runRed });
}

/**
 * The runs of every event filter the source asks for, one read each, or the error a refused read threw.
 * A 404 on the RUNS read says the repository has no such workflow; every other failure (403, 5xx, a timeout, a body that does not parse) is a refused read.
 * The other filters would answer the same 404, and a refused read is refused whole.
 * An answer with no run list is `null`: the workflow exists, or the answer is not about a workflow.
 * @param run how `gh` is run
 * @param source the repository read
 * @param repo the source's repository
 * @returns the run lists, or the error a refused read threw
 */
function readRunLists(run: RowsRun, source: TrunkSource, repo: string): { answers: (any[] | null)[] } | { error: unknown } {
  const filters = source.eventFilters.length === 0 ? [null] : source.eventFilters;
  const answers: (any[] | null)[] = [];
  for (const filter of filters) {
    try {
      answers.push(rows().trunkRunsOf({ repo, workflow: source.workflow, eventFilter: filter, run }));
    } catch (error) {
      return { error };
    }
  }
  return { answers };
}

/**
 * An answer that carries a run list is the workflow existing, runs or none: that is what a later 404 is told from, so the marker says `present` here,
 * and the newest COMPLETED verdict run of the lists is what the order is read from.
 * @param answers the run lists the reads carried
 * @param seams what the marker write and the verdict read need
 * @param seams.marker the marker read before the runs
 * @param seams.markerPath where the marker lives, or `null` when it cannot be resolved
 * @param seams.now the clock's reading
 * @param seams.report where a line that cannot be unsaid is written
 * @returns the newest verdict run, or `null` when there is none
 */
function newestAfterRuns(answers: (any[] | null)[], { marker, markerPath, now, report }: { marker: WorkflowMarker | null; markerPath: string | null; now: number; report: (line: string) => void; }): { id: number; head_sha: string; conclusion: string; html_url: string; event?: string; } | null {
  if (marker?.state !== "present" && answers.some((a) => a !== null)) writeMarker(markerPath, { state: "present", at: now }, report);
  return newestVerdictRun({ workflow_runs: answers.flatMap((a) => a ?? []) });
}

/** What the facts of the newest verdict run are read from: the read, the source and its repository, the run itself, and whether it read red. */
type FactsSeams = { run: RowsRun; source: TrunkSource; repo: string; newest: { id: number; head_sha: string; conclusion: string; html_url: string; event?: string; }; runRed: boolean };

/**
 * The facts of the newest verdict run: the jobs it carries and the red leg a green run hides, then the re-check, the failing tests and the origin PR,
 * carried with the repository's key when the source has one.
 * A green run's jobs are read too, because a red `continue-on-error` leg is visible only there, and a green run whose jobs could not be read is unknown rather than green.
 * A red run whose jobs were not read is still red, with no job named.
 * The primary's facts carry no repository or key, and a push's event is left out, so those stay what they were.
 * @param seams what the facts are read from
 * @param seams.run how `gh` is run
 * @param seams.source the repository read
 * @param seams.repo the source's repository
 * @param seams.newest the newest verdict run
 * @param seams.runRed whether the run itself read red
 * @returns the facts, or `null` when a green run says the trunk is not red, `undefined` when its jobs could not be read
 */
function factsOfNewestRun({ run, source, repo, newest, runRed }: FactsSeams): { runId: number; url: string; sha: string; failedJobs: string[]; failingTests: string[] | null; recheck: "pass" | "fail" | "unknown"; parentFailingTests: string[] | null; originPr: { number: number; title: string; session: string | null; } | null; repo?: string; repoKey?: string; event?: string; leg?: string; } | null | undefined {
  const jobsRead = tryRead(() => rows().jobsOfRun(repo, newest.id, run) as any[]);
  const jobs = jobsRead ?? [];
  const failedJobs = jobs.filter((j: any) => j.conclusion === "failure").map((j: any) => String(j.name));
  const leg = runRed ? undefined : failedJobs.find((name: string) => CROSS_REPO_LEG.test(name));
  if (!runRed && leg === undefined) return jobsRead !== null ? null : undefined;
  const recheck = recheckOf(run, source, jobs);
  const failingTests = failedJobs.includes(source.testJob) ? readFailingTests(run, source, newest.id) : null;
  const facts = { runId: newest.id, url: newest.html_url, sha: newest.head_sha, failedJobs, failingTests, recheck: recheck.result, parentFailingTests: recheck.parentFailingTests, originPr: readOriginPr(run, repo, newest.head_sha) };
  return source.repoKey === "" ? facts : { ...facts, repo, repoKey: source.repoKey, ...(newest.event === "schedule" ? { event: newest.event } : {}), ...(leg === undefined ? {} : { leg }) };
}

/**
 * A refusal is reported by the caller as a fact it does not have, never as an empty answer.
 * @template T
 * @param read the read to make
 * @returns what the read answered, or `null` when it was refused or its answer was not the shape asked for
 */
function tryRead<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

/**
 * Which merged PR introduced `sha`, and which session it carried -- resolved by GitHub itself (the commit's
 * associated-PR list), never parsed out of the merge message.
 * @param run how `gh` is run
 * @param repo the repository the commit is in
 * @param sha the commit to find the pull request of
 */
function readOriginPr(run: RowsRun, repo: string, sha: string): { number: number; title: string; session: string | null; } | null {
  const pull = tryRead(() => rows().originPullOfCommit({ repo, sha, run }));
  if (pull === null) return null;
  const session = pull.labels.find((n: string) => n.startsWith(SESSION_PREFIX));
  return { number: pull.number, title: pull.title, session: session ? session.slice(SESSION_PREFIX.length) : null };
}

/**
 * The failing test identities of the test job in a run's failed log, or `null` when the log could not be read.
 * @param run how `gh` is run
 * @param source the repository the run belongs to
 * @param runId the run whose failed log is read
 * @returns the failing test identities, or `null` when the log could not be read
 */
function readFailingTests(run: RowsRun, source: TrunkSource, runId: number): string[] | null {
  try {
    return failingTestsFromJobLog(rows().failedLogOfRun(source.repo, runId, run), source.testJob);
  } catch {
    return null;
  }
}

/**
 * The failing test identities for the named job's lines inside a `gh run view --log-failed` dump, which
 * tab-separates every failed step as `job\tstep\tline`. The same TAP parser the parent re-check uses, so
 * "the same test" means the same thing measured the same way on both sides.
 * `null` when the job has no lines here or names no real failing subtest.
 * The timestamp comes off first, because `summarizeTestLog`'s `not ok` pattern is anchored to the start of a line, so a timestamped one matches nothing, silently.
 * @param logFailedOutput the `gh run view --log-failed` dump
 * @param jobName the job whose lines are read
 */
export function failingTestsFromJobLog(logFailedOutput: string, jobName: string): string[] | null {
  const prefix = `${jobName}\t`;
  const jobLines = logFailedOutput.split("\n")
    .filter((line) => line.startsWith(prefix))
    .map((line) => line.split("\t").slice(2).join("\t").replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z /, ""));
  if (jobLines.length === 0) return null;
  const { verdict, notOkLines } = summarizeTestLog(jobLines.join("\n"));
  return verdict === "fail" ? notOkLines.map(testIdentity) : null;
}

/**
 * The re-check's answer from the annotation its job wrote on the check run. A repository with no re-check job reads `unknown`, because its gate tests the tool against the project at `main`, which moves on its own.
 * @param run how `gh` is run
 * @param source the repository read
 * @param jobs the jobs of the newest verdict run
 */
function recheckOf(run: RowsRun, source: TrunkSource, jobs: any[]) {
  const job = source.recheckJob === null ? undefined : jobs.find((j) => j.name === source.recheckJob);
  const annotations = job ? tryRead(() => rows().annotationsOfCheckRun({ repo: source.repo, checkRunId: job.id, run })) : null;
  return recheckFromAnnotations(annotations);
}

/**
 * The parent re-check's recorded answer, and the failing test names it saw, from the annotation
 * `trunk.yml`'s `trunkRecheck` job wrote. `unknown` for anything this cannot read: an absent annotation
 * is not a pass, and a pass is the only answer that blames the merge.
 * @param annotations the check run's annotations, or `null` when they could not be read
 */
export function recheckFromAnnotations(annotations: { message?: string; }[] | null): { result: "pass" | "fail" | "unknown"; parentFailingTests: string[] | null; } {
  for (const { message } of annotations ?? []) {
    const match = /^RECHECK_RESULT=(pass|fail|unknown)$/m.exec(String(message ?? ""));
    if (!match) continue;
    const named = String(message).split("\n").filter((line) => /^not ok \d+/.test(line)).map(testIdentity);
    return { result: (match[1] as "pass" | "fail" | "unknown"), parentFailingTests: named.length > 0 ? named : null };
  }
  return { result: "unknown", parentFailingTests: null };
}

/**
 * NEVER THROWS INTO THE TICK: a marker that could not be written is said, and the next tick asks again.
 * @param path where the marker is written, or `null` when it cannot be resolved
 * @param marker the marker to write
 * @param report where the line about a marker that was not written goes
 */
function writeMarker(path: string | null, marker: WorkflowMarker, report: (line: string) => void): void {
  if (path === null) return;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(marker));
  } catch (cause) {
    report(`trunk-red: the marker ${path} was not written (${String((cause as Error)?.message ?? cause).split("\n")[0]}), so the read is made again next tick`);
  }
}

/**
 * A 404 on the runs read. THE TWO CASES ARE TOLD APART BY THE MARKER, and neither is the `undefined` of a refused read for the first:
 *   - NEVER HAD IT (no marker, or `absent`): `null`, nothing to be red, said once per repository per day.
 *   - HAD IT (`present`): the workflow was renamed or deleted, or the read lost its access (GitHub answers an unreadable repository 404 too), so `main` is
 *     UNREAD and not green (`undefined`, which the failure ledger does not end a standing red on), and it is said every tick, as `gh`'s own line was.
 * @param source the repository whose workflow is missing
 * @param marker the marker read before the runs
 * @param given where the marker lives, the clock and the line's destination
 * @param given.markerPath where the marker lives, or `null` when it cannot be resolved
 * @param given.now the clock's reading
 * @param given.report where a line that cannot be unsaid is written
 */
function noSuchWorkflow(source: TrunkSource, marker: WorkflowMarker | null, { markerPath, now, report }: { markerPath: string | null, now: number, report: (line: string) => void }): null | undefined {
  if (marker?.state === "present") {
    report(`${source.repo}: ${source.workflow} on main answered 404 though it had runs before, so its trunk is not read`);
    return undefined;
  }
  writeMarker(markerPath, { state: "absent", at: now }, report);
  report(`${source.repo}: no ${source.workflow} on main, so its trunk is not read`);
  return null;
}

/**
 * @param source the repository whose marker it is
 * @param stateDir the state directory, or `undefined` for the default
 * @returns where the source's marker is, or `null` when the state directory cannot be resolved: the read is then made and said every tick, never thrown into the tick
 */
function markerPathOf(source: TrunkSource, stateDir: string | undefined): string | null {
  try {
    return join(stateDir ?? stateEntryPath(""), `trunk-workflow-${`${source.repo}-${source.workflow}`.replace(/[^A-Za-z0-9._-]/g, "-")}`);
  } catch {
    return null;
  }
}

/**
 * @param path the marker's file, or `null` when it cannot be resolved
 * @returns the marker, or `null` when there is none or it cannot be read (an unreadable marker is no marker: the read is made and the line said)
 */
function readMarker(path: string | null): WorkflowMarker | null {
  if (path === null) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return readableMarker(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Whether the parsed marker file can be read: it names a state the marker takes, and its time is a number.
 * @param parsed the marker file's parsed content, as it was read
 * @returns whether the marker can be read
 */
function readableMarker(parsed: any): boolean {
  return (parsed?.state === "present" || parsed?.state === "absent") && Number.isFinite(parsed.at);
}

/**
 * The newest COMPLETED run that said `success` or `failure` -- or `null` when there is none, and `null`
 * is also what a run that is merely red-then-cancelled returns, deliberately.
 *
 * A CANCELLED OR SKIPPED RUN SAYS NOTHING ABOUT `main`, so it is looked through rather than read as
 * green: someone cancelling a run must not silence a red that is still true, and must not raise one either.
 * A run still in flight is looked through for the same reason. `created_at` is compared as a string
 * because ISO-8601 sorts lexically.
 *
 * @param payload the `actions/workflows/<f>/runs` body
 */
export function newestVerdictRun(payload: {
        workflow_runs?: {
            id: number; head_sha: string; status: string; conclusion: string | null;
            html_url: string; created_at: string; event?: string;
        }[];
    } | null): { id: number; head_sha: string; conclusion: string; html_url: string; event?: string; } | null {
  const runs = (payload?.workflow_runs ?? [])
    .filter((r) => r.status === "completed" && (r.conclusion === "success" || r.conclusion === "failure"))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return runs.length === 0 ? null : (runs[0] as any);
}

/**
 * @param red a repository other than the primary's carries its key
 * @param red.repoKey the string
 */
const isKeyed = (red: { repoKey?: string; }) => (red.repoKey ?? "") !== "";

/**
 * WHO OWES IT. The primary's own: the merged PR's session, else `engineers`, with `engineers` as the way out. An inherited failure goes to `engineers`, because waking the merged pull request's author for a failure they did not cause is the misattribution the old revert made.
 * For another repository the merging session is usually a released worker, and an engineer refuses an order that is not its own row's, so `engineers` reaches nobody there. `product-manager` is the addressee when no merge is known, and the way out otherwise; it has none of its own, and a seat that cannot be woken is reported by the wake, never routed to a pool that refuses.
 * A nightly has no commit of its own, so the session that merged the newest commit does not owe it.
 * @param red the red run's facts
 * @param attribution whose failure it is
 */
function addressee(red: NonNullable<ReturnType<typeof readTrunkRed>>, attribution: ReturnType<typeof attributionOf>): { session: string; fallback?: string; } {
  const owner = red.originPr?.session ?? null;
  if (isKeyed(red) && red.event === "schedule") return { session: ROUTER };
  if (isKeyed(red)) {
    return owner === null || owner === ROUTER ? { session: ROUTER } : { session: owner, fallback: ROUTER };
  }
  const session = attribution.kind === "inherited" || owner === null ? "engineers" : owner;
  return session === "engineers" ? { session } : { session, fallback: "engineers" };
}

/** The standing seat that reads rows and process first (`.claude/rules/org-routing-and-timers.md`), and the receiver of a red in a repository that is not the primary. */
const ROUTER = "product-manager";

/**
 * THE SUBJECT IS THE MERGED PR WHEN KNOWN (`pr-<n>`), else the sha. A keyed repository's carries its key (`pr-agent-org#56`), which `stuckRowOf`
 * reads as NO row: its number is that repository's, and `pr-56` would have the breaker label a11ign's #56.
 * The merged pull request is the subject so that the stuck breaker can label it `answer:ceo` and reach the session that unsticks it; the `answer-owed` reader asks for closed pull requests by label, because the merged one is no longer open.
 * @param red the red run's facts
 * @param sha8 the first eight characters of the sha
 */
function subjectOf(red: NonNullable<ReturnType<typeof readTrunkRed>>, sha8: string) {
  const key = red.repoKey ?? "";
  if (red.originPr) return `pr-${subjectRef(key, red.originPr.number)}`;
  return isKeyed(red) ? `trunk-${key}-${sha8}` : `trunk-${sha8}`;
}

/**
 * THE LEG, NAMED. The run and `gate` read `success`, so the fixer reading the run page sees green and would stop: the order says
 * where the red is and why nothing blocked.
 * @param leg the job name of the red leg
 */
const legParagraph = (leg: string) => `THE RED IS THE \`${leg}\` LEG, NOT \`own\`, AND \`gate\` READ GREEN. That leg is \`continue-on-error\`, so the run and the required check say `
  + `\`success\` while it fails and nothing blocked. Its tests read what is outside the repository (the core's workflows and baselines, the tool at its `
  + "newest tag), so it goes red when no commit of this repository changed. Read that job's log, not `gate`'s.\n";

const NIGHTLY_PARAGRAPH = "THIS IS THE SCHEDULED (NIGHTLY) RUN, NOT A MERGE: it has no commit of its own, so it reads red because something it reads moved "
  + "(the tool at its newest tag, the registry, a pinned core). The commit above is only the newest on `main`; it is not the cause until you have shown it is.\n";

/** What a repository with no parent re-check can say (decision 1 of the header): never that a merge is to blame. */
const NO_RECHECK_PARAGRAPH = "NO PARENT RE-CHECK RUNS FOR THIS REPOSITORY, so this cannot say whether the merge is the cause. Its `gate` "
  + "tests the tool against the project at `main`, which moves on its own: the failure may be the project's change and not this merge's. "
  + "Treat it as nobody's until you have read the run and shown otherwise.";

const RULING_PARAGRAPH = "THE RULING (chairman, 2026-09-24): the org always fixes forward. Nothing reverts a merge, no CI job "
  + "and no session -- not a `revert/` branch, not `git revert`, not \"revert as a fallback after N minutes\". "
  + "#2341 would have removed a correct doc for a two-entry map miss in a test, and the fix was smaller "
  + "than the re-land.\n";

/**
 * What makes the fix findable by `readFixRow` (`messaging/sources/readers.ts`), which lists open items labelled `incident` and matches an `Incident: <key>` body
 * line. Without this sentence the fix is invisible and the chairman's message says nobody has picked the incident up while a pull request is open.
 */
const FIX_MARKER = "Mark it so the chairman's messages can find it: label it `incident` (`gh label create incident` first if `gh` says it does not exist) "
  + "and put the line `Incident: incident:trunk-red` on a line of its own in its body.";

const OWN_INSTRUCTIONS = "SO: read the failing test, find the smallest change that makes it true, and open THAT as a pull "
  + "request now, naming this merge in it. " + FIX_MARKER + " Other pull requests KEEP MERGING while you do (a red main "
  + "already stops the ones that touch the break, and `trunkGate` still refuses a merge that silently "
  + "undoes work); the fix goes first because this order outranks every other, not because the queue stops.\n"
  + "If you cannot tell what to fix, say so on the merged pull request and route it -- but say it there, "
  + "do not hold this order in silence. It is offered again every twenty minutes until `main` is green.";

/** For the receiver that is not an engineer: it files the work, and the gate's own `ready-row-unclaimed` order carries it to one who can claim. */
const ROUTED_INSTRUCTIONS = "SO, AND YOU ARE NOT ASKED TO FIX IT YOURSELF: read the run, then FILE ONE "
  + `\`${READY_LABEL}\`, \`${LANE_PREFIX}any\` row (\`pnpm run row-file\`; `
  + "rows for this repository are tracked in the primary's tracker) naming the run above, the failing job and this sha, with the failing file "
  + "as its Region and the fix-forward as its done-when. " + FIX_MARKER + " An engineer claims it from the gate's `ready-row-unclaimed` order. If a row for "
  + "this red is already open, say so on it and stop. Other pull requests KEEP MERGING meanwhile. "
  + "It is offered again every twenty minutes until `main` is green.";
