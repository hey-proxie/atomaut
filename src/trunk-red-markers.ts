/**
 * Split out of `src/trunk-red.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: RED_TRUNK_POLICY, WorkflowMarker, attributionOf, failingTestsFromJobLog, newestVerdictRun, writeMarker. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { summarizeTestLog, testIdentity } from "./parent-recheck-summary.ts";

/** What a source's marker file holds: `present` once its runs read answered 200 (the workflow exists), `absent` once it answered 404, and when. */
export type WorkflowMarker = { state: "present" | "absent", at: number };

/**
 * THE POLICY THE ROW ASKED TO BE DECIDED, WRITTEN AS DATA SO A TEST CAN PIN IT (#2356 done-when 3).
 *
 * WHILE A FIX IS IN FLIGHT, OTHER PULL REQUESTS KEEP MERGING. Nothing freezes the queue, for three reasons
 * that each stand alone:
 *   1. A FREEZE NEEDS A MECHANISM THIS ORG DOES NOT HAVE AND COULD NOT SAFELY BUILD HERE. The
 *      `merge-queue-main` ruleset and `branches/main/protection` are admin surfaces, and a session that
 *      edits either to stop merges holds a hole in the requirement (`main-review-requirement.md`).
 *   2. A RED `main` ALREADY STOPS THE MERGES THAT WOULD MAKE IT WORSE. The queue tests each PR's merge
 *      result with the full gate, so a change that touches the broken area reads red on its own and does
 *      not land; what lands is what is independent of the break -- and holding that back is the cost the
 *      chairman's "always fix forward" ruling exists to avoid, because it slows the fix's own reviewers.
 *   3. `trunkGate` KEEPS RUNNING. The one way a merge onto a red `main` does real damage -- silently undoing
 *      work already there (#411) -- is still refused by `trunk-revert-guard.ts`, red or not.
 *
 * THE FIX GOES FIRST BY THE ORDER, NOT BY THE QUEUE: it is the first order `decide` emits, ahead of every
 * other cause, not withheld by a drain, and re-offered on `wake`'s twenty-minute expiry until `main` is
 * green. JUMPING THE FIX PR PAST THE MERGE QUEUE (`enqueuePullRequest`'s `jump`) IS NOT BUILT HERE -- the
 * mutation exists (schema read 2026-09-24) but arming it is a write that only a live queue can verify,
 * and a queue jump that misfires costs more than the wait it saves. It is its own row, #2391.
 */
export const RED_TRUNK_POLICY = Object.freeze({
  othersKeepMerging: true,
  fixOrderIsFirst: true,
  fixPrJumpsQueue: false,
});

/**
 * WHOSE FAILURE IS IT -- three answers, because the third is real and folding it into either of the others
 * is what made the old revert wrong twice.
 *
 * `own`: the parent PASSES the suite now (or only the silent-undo guard failed, a question about THIS
 * merge's own two parents), or it fails something DISJOINT from what this merge failed (#1359).
 * `inherited`: the parent fails the SAME test now, on a tree this merge did not touch -- the world's
 * failure (a wall-clock assertion, an outage, a dependency that moved), or one already on `main`.
 * `unknown`: the re-check could not run, or could not name the tests on one side. The order is still sent.
 *
 * @returns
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

/**
 * The failing test identities for the named job's lines inside a `gh run view --log-failed` dump, which
 * tab-separates every failed step as `job\tstep\tline`. The same TAP parser the parent re-check uses, so
 * "the same test" means the same thing measured the same way on both sides.
 * `null` when the job has no lines here or names no real failing subtest.
 * @returns
 */
export function failingTestsFromJobLog(logFailedOutput: string, jobName: string): string[] | null {
  const prefix = `${jobName}\t`;
  const jobLines = logFailedOutput.split("\n")
    .filter((line) => line.startsWith(prefix))
    // The timestamp has to come off first: `summarizeTestLog`'s `not ok` pattern is anchored to the START
    // of a line, so a timestamp-prefixed one matches nothing, silently -- measured against a real run's log.
    .map((line) => line.split("\t").slice(2).join("\t").replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z /, ""));
  if (jobLines.length === 0) return null;
  const { verdict, notOkLines } = summarizeTestLog(jobLines.join("\n"));
  return verdict === "fail" ? notOkLines.map(testIdentity) : null;
}

/** NEVER THROWS INTO THE TICK: a marker that could not be written is said, and the next tick asks again. */
export function writeMarker(path: string | null, marker: WorkflowMarker, report: (line: string) => void): void {
  if (path === null) return;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(marker));
  } catch (cause) {
    report(`trunk-red: the marker ${path} was not written (${String((cause as Error)?.message ?? cause).split("\n")[0]}), so the read is made again next tick`);
  }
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
 * @returns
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
