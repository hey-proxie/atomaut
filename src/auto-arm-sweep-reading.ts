/**
 * Split out of `src/auto-arm-sweep.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CONFIRM_ARMED_READS, CONFIRM_ARMED_WAIT_MS, MERGED_MEANWHILE_READS, MERGED_MEANWHILE_WAIT_MS, SWEEP_WAIT_ENV, armFailureVerdict, confirmArmed, mergedMeanwhile, readArmed, readMerged, reads, refusalBeforeArming, retryRead, sleepSync, waitBetweenReads. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { authorshipVerdict } from "./lane-ownership.ts";
import { ejectionVerdict } from "./pr-armed-state.ts";
import { blockerVerdict } from "./arm-pr.ts";
import { delegates, runOrOwn } from "./plugins/rows.ts";
import { crossRepoRedVerdict } from "./cross-repo-red.ts";
import { deliberateRefusalVerdict } from "./deliberate-refusal.ts";
import { attempt } from "./lib/attempt.ts";

// What the sweep asks of the code host (A11-160, step 5): the GitHub plugin's `rows`.
export const reads = delegates("openPullRequestsQueryArgs", "readOpenPullNodes", "isMergedPull", "isArmedPull", "readSweepFacts", "isCrossRepositoryPull", "readOutsideArmListed", "armedNodeOf", "armPullAuto");

/** The variable `waitBetweenReads` honours; only the tests that spawn the sweep set it. */
export const SWEEP_WAIT_ENV = "ATOMAUT_SWEEP_WAIT_MS";

/**
 * THE BOUND ON THAT RE-READ (#1306), named because neither number explains itself. The measured failures sat
 * within about a second of `merged_at`, so three waits of two seconds give the API six seconds to catch up,
 * and a genuinely failed arm costs the sweep at most that long before it reports FAILED TO ARM.
 */
export const MERGED_MEANWHILE_READS = 4;

export const MERGED_MEANWHILE_WAIT_MS = 2_000;

/** Same bound as `MERGED_MEANWHILE_READS`/`_WAIT_MS` (#1306) -- the race is the same shape either direction. */
export const CONFIRM_ARMED_READS = 4;

export const CONFIRM_ARMED_WAIT_MS = 2_000;

/**
 * #3487: THE ASKS THE SWEEP MAKES OF THE API AFTER `sweepDecision` SAID YES, as one verdict so a test drives the path
 * `main` takes. Authorship first (#3254), then the queue history: an ejected PR with an unmoved head is not armed,
 * because `arm-pr` refuses it and the sweep would arm on the same event what `arm-pr` just refused. Then #3544: a row the PR
 * closes with an open `blocked-by` edge. Last, agent-org#992: a lab PR whose cross-repo leg fails on a file the newest trunk run passed,
 * with no `Cross-repo-red: <row>` line. `prBody` is the PR's body as read; a body that was not read is `cannot-ask`.
 * @returns
 */
export function refusalBeforeArming({ number, repo, author, prBody, run }: { number: string; repo: string; author: string; prBody: string | null; run?: (ghArgs: string[]) => string; }): { kind: "clear"; } | { kind: "refused" | "ejected" | "cannot-ask"; why: string; } | { kind: "open-blocker"; why: string; blockers: number[]; } | { kind: "cross-repo-red"; why: string; files: string[]; } | { kind: "deliberate"; why: string; } {
  const runner = runOrOwn(run);
  const authorship = authorshipVerdict({ number, repo, author, run: runner });
  if (authorship.kind !== "clear") return authorship;
  const ejection = ejectionVerdict({ number, repo, run });
  if (ejection.kind !== "clear") return ejection;
  const blocker = blockerVerdict({ repo, prBody, run });
  if (blocker.kind !== "clear") return blocker;
  const crossRed = crossRepoRedVerdict({ number, repo, prBody, run: runner });
  if (crossRed.kind !== "clear") return crossRed;
  // agent-org#1501: LAST, because it is the dearest ask (the branch's tip, the approvals, the closing references). A refusal is announced on the pull request
  // as the blockers are; `cannot-ask` is a refusal to arm.
  const deliberate = deliberateRefusalVerdict({ number, repo, author, run: runner });
  return deliberate.kind === "clear" ? deliberate : deliberate.kind === "refused" ? { kind: "deliberate", why: deliberate.why } : deliberate;
}

/**
 * THE ARM CALL THREW -- AND THE STATE IS READ, NEVER THE EXIT CODE. `gh` exits non-zero for a merged PR,
 * an already-queued one, an unmergeable one and a network fault alike, so the message text cannot tell
 * them apart; this asks the API, the same rule `disarmVerdict` follows for the mirror case.
 *
 * MERGED MEANWHILE IS THE ORDINARY CASE ON A FAST MAIN (#845 at 17:25:53Z): the candidate list is read at
 * the top of a run, and on a main taking eight merges in half an hour a PR can go green, arm itself and
 * land before this line.
 *
 * ARMED MEANWHILE IS THE SAME RACE ONE STEP EARLIER (#2004), and it is what the candidate read's own fix
 * cannot close: a PR that arms between the list and the arm is still queued rather than merged, so
 * `mergedMeanwhile` answers `false` for it and the run went red on a PR that did exactly what it should.
 * Fixing only the candidate read leaves that race; fixing only this leaves the sweep spending an arm call
 * per queued PR per run. Both, or neither is finished.
 *
 * THE COST IS PAID BY THE FAILING PATH ONLY. A genuine failure now costs two bounded re-reads rather than
 * one -- both answers must be `false` before FAILED TO ARM is believed -- and a PR that merged or armed
 * meanwhile short-circuits on the first `true`.
 *
 * @param [deps]
 * @param deps.number the string
 * @param deps.repo the string
 * @param deps.cause the cause
 * @returns
 */
export function armFailureVerdict({ number, repo, cause }: { number: string; repo: string; cause: unknown; }, { merged = mergedMeanwhile, armed = confirmArmed }: { merged?: (n: string, r: string) => boolean; armed?: (n: string, r: string) => boolean; } = {}): { failed: boolean; line: string; } {
  if (merged(number, repo)) {
    return { failed: false, line: `SWEEP: #${number} SKIPPED -- merged meanwhile, between this run's `
      + "candidate read and its arm. Nothing to arm and nothing wrong." };
  }
  if (armed(number, repo)) {
    return { failed: false, line: `SWEEP: #${number} SKIPPED -- armed meanwhile: the API reports it `
      + "auto-merging or in the merge queue, between this run's candidate read and its arm. The arm this "
      + "run attempted was already unnecessary, and `gh`'s non-zero exit is that, not a failure." };
  }
  return { failed: true,
    line: `SWEEP: #${number} FAILED TO ARM -- ${cause instanceof Error ? cause.message : cause}` };
}

/**
 * DID THE ARM ACTUALLY TAKE? Asked of the API, never inferred from `gh pr merge --auto` not throwing
 * (#1729). `gh` printed "already queued to merge" to STDERR while exiting 0 for #1727 -- the success
 * path ran, `ARMED` was logged, and `autoMergeRequest` stayed `null` for 6+ minutes across two sweeps.
 * The shell call not throwing is evidence the command was accepted, not evidence the mutation landed.
 *
 * Read as `auto_merge != null` OR already merged -- a fast main can land the PR between the arm call
 * and this read, same race `mergedMeanwhile` answers for the mirror case, so a landed PR counts as
 * confirmed rather than forcing a read of a field that a merged PR may no longer carry.
 *
 * @param number the string
 * @param repo the repository the pull request is in
 * @param [deps]
 * @param deps.read the function
 * @param deps.sleep the function
 * @param deps.log the function
 * @returns
 */
export function confirmArmed(number: string, repo: string, { read = readArmed, sleep = sleepSync, log = console.log }: {
    read?: (number: string, repo: string) => boolean; sleep?: (ms: number) => void;
    log?: (line: string) => void;
} = {}): boolean {
  return retryRead({ number, repo, label: "confirm-armed", reads: CONFIRM_ARMED_READS,
    waitMs: CONFIRM_ARMED_WAIT_MS, read, sleep, log });
}

/** One read of whether the arm took, from the API. @param {string} number @param {string} repo */
function readArmed(number: string, repo: string) {
  return reads.isArmedPull({ repo, number });
}

/**
 * DID THIS PR MERGE BETWEEN THE CANDIDATE READ AND THE ARM? Asked of the API, never inferred from the
 * failure's message: `gh pr merge --auto` exits non-zero for a merged PR, an unmergeable one and a
 * network fault alike.
 *
 * ASKED MORE THAN ONCE (#1306). The race it answers is the `arm` job merging the very PR this sweep listed,
 * and ONE read at that instant got the pre-merge answer: 3 of 3 `pull_request` failures of `auto-arm` on
 * 2026-09-13 (#1289, #1291, #1295) printed FAILED TO ARM in the same second as the PR's `merged_at`, or one
 * second after it. So a `false` is re-read, a bounded number of times with a named wait between, before it
 * is believed.
 *
 * UNREADABLE IS NOT MERGED. A lookup that fails counts as `false`, so the caller reports FAILED TO ARM --
 * which is the honest answer, because not knowing why an arm failed is not the same as knowing it was
 * harmless. This is `armabilityOf`'s "Unreadable is not unheld" pointed at a different question. But the
 * failure is PRINTED WITH ITS CAUSE: a bare `catch` made "the lookup failed" and "not merged yet" the same
 * FAILED TO ARM line, which is why #1306 could not say which of the two its third case was.
 *
 * @param number the string
 * @param repo the repository the pull request is in
 * @param [deps]
 * @param deps.read the function
 * @param deps.sleep the function
 * @param deps.log the function
 * @returns
 */
export function mergedMeanwhile(number: string, repo: string, { read = readMerged, sleep = sleepSync, log = console.log }: {
    read?: (number: string, repo: string) => boolean; sleep?: (ms: number) => void;
    log?: (line: string) => void;
} = {}): boolean {
  return retryRead({ number, repo, label: "merged-meanwhile", reads: MERGED_MEANWHILE_READS,
    waitMs: MERGED_MEANWHILE_WAIT_MS, read, sleep, log });
}

/**
 * THE BOUNDED, WAITED RE-READ ITSELF, shared by `mergedMeanwhile` (#1306) and `confirmArmed` (#1729) --
 * same race, asked of a different field. Believes the first `true`; a throw is logged WITH ITS CAUSE and
 * counts as `false` for that attempt, never short-circuiting the loop, because not knowing why a read
 * failed is not the same as knowing the thing it was asking about is false.
 * @returns
 */
function retryRead({ number, repo, label, reads, waitMs, read, sleep, log }: {
        number: string; repo: string; label: string; reads: number; waitMs: number;
        read: (number: string, repo: string) => boolean; sleep: (ms: number) => void;
        log: (line: string) => void;
    }): boolean {
  for (let round = 1; round <= reads; round += 1) {
    const answer = attempt(() => read(number, repo));
    if (answer.ok && answer.value) return true;
    if (!answer.ok) {
      log(`SWEEP: #${number} ${label} read ${round}/${reads} FAILED -- `
        + `${answer.error instanceof Error ? answer.error.message : answer.error}`);
    }
    if (round < reads) sleep(waitBetweenReads(waitMs));
  }
  return false;
}

/**
 * THE WAIT A TEST MAY SHORTEN, AND NOTHING ELSE MAY (#3768). The three process-form tests spawn the whole sweep against
 * a fake `gh` that never changes its answer, so no injected `sleep` reaches them and each read used to exhaust its
 * retries in real time (33 waits of 2 s, measured). They set this variable to `0` in the SPAWNED sweep's environment.
 * Production leaves it unset, and no unit file, workflow or script sets it (`sweep-wait-override.test.ts` reads them),
 * so an unset or unreadable value is the real wait: a value that is not a whole number of milliseconds is ignored
 * rather than guessed at, because a typo must not turn the race window into zero.
 * @param realMs @param {NodeJS.ProcessEnv} [env]
 */
export function waitBetweenReads(realMs: number, env: NodeJS.ProcessEnv = process.env) {
  const given = env[SWEEP_WAIT_ENV];
  return given !== undefined && /^\d+$/.test(given) ? Number(given) : realMs;
}

/** Blocks for `ms`. `main()` is synchronous end to end, like every `gh` call it makes. @param {number} ms */
function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, ms);
}

/** One read of whether the PR merged, from the API. @param {string} number @param {string} repo */
function readMerged(number: string, repo: string) {
  return reads.isMergedPull({ repo, number });
}
