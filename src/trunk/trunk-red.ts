// @ts-check
import type { AttributionInput, Attribution, CheckAnnotation, RecheckAnswer, TrunkSource, VerdictRun, VerdictRunPayload } from "./trunk-red.types.ts";
import { summarizeTestLog, testIdentity } from "../queue/parent-recheck-summary.ts";
import { REPO } from "../project/project-identity.ts";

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

/** The primary project's: `trunk.yml` in `REPO`, read exactly as it always was. */
export const PRIMARY_TRUNK = Object.freeze({ repo: REPO, repoKey: "", workflow: TRUNK_WORKFLOW, testJob: BUILD_TEST_JOB,
  recheckJob: RECHECK_JOB, eventFilters: Object.freeze([]), crossRepoLeg: false });

/**
 * `push` is the merge itself and `schedule` the nightly (`pull_request` and `merge_group` say nothing about `main`).
 * The nightly runs with no commit, and reads red when the tool it tests moves.
 */
const CODE_REPOSITORY_EVENT_FILTERS: readonly string[] = Object.freeze(["event=push", "event=schedule"]);

/**
 * A declared code repository's: its `ci.yml`, whose one job `gate` is the required check and runs the suite. A repository declared with no
 * `ci.yml` answers 404, which is a refused read (`undefined`, nothing emitted) and never a red.
 * @param repositoryKey the key the repository is declared under
 * @param repository the repository's owner and name
 * @returns the source the repository's trunk is read from
 */
export function trunkOfCodeRepository(repositoryKey: string, repository: string): TrunkSource {
  return { repo: repository, repoKey: repositoryKey, workflow: "ci.yml", testJob: "gate", recheckJob: null, eventFilters: CODE_REPOSITORY_EVENT_FILTERS, crossRepoLeg: true };
}

/** The most parent failures the recheck records: an annotation is bounded, and a parent this broken is named by its first few. */
export const MAX_RECORDED_PARENT_FAILURES = 30;

/** How long a repository found to have NO such workflow is not asked again, and how often it is said. */
export const NO_WORKFLOW_RECHECK_EVERY_MS = 86_400_000;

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
export function attributionOf({ recheck, pushFailingTests, parentFailingTests }: AttributionInput): Attribution {
  if (recheck === "pass") return { kind: "own", shared: [] };
  if (recheck === "unknown" || pushFailingTests === null || parentFailingTests === null) {
    return { kind: "unknown", shared: [] };
  }
  const shared = pushFailingTests.filter((name) => parentFailingTests.includes(name));
  return { kind: shared.length === 0 ? "own" : "inherited", shared };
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
 * The parent re-check's recorded answer, and the failing test names it saw, from the annotation
 * `trunk.yml`'s `trunkRecheck` job wrote. `unknown` for anything this cannot read: an absent annotation
 * is not a pass, and a pass is the only answer that blames the merge.
 * @param annotations the check run's annotations, or `null` when they could not be read
 */
export function recheckFromAnnotations(annotations: CheckAnnotation[] | null): RecheckAnswer {
  if (annotations === null) return { result: "unknown", parentFailingTests: null };
  for (const { message } of annotations) {
    const recorded = recheckRecordedIn(message);
    if (recorded !== null) return recorded;
  }
  return { result: "unknown", parentFailingTests: null };
}

function recheckRecordedIn(message: string | undefined): RecheckAnswer | null {
  const match = /^RECHECK_RESULT=(pass|fail|unknown)$/m.exec(String(message ?? ""));
  if (!match) return null;
  const named = String(message).split("\n").filter((line) => /^not ok \d+/.test(line)).map(testIdentity);
  return { result: (match[1] as "pass" | "fail" | "unknown"), parentFailingTests: named.length > 0 ? named : null };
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
export function newestVerdictRun(payload: VerdictRunPayload): VerdictRun | null {
  const runs = (payload?.workflow_runs ?? [])
    .filter((r) => r.status === "completed" && (r.conclusion === "success" || r.conclusion === "failure"))
    .toSorted((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return runs.length === 0 ? null : (runs[0] as any);
}
