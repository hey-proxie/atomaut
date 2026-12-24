import { reads, type Run } from "./code-host-reads.ts";
import { enqueueAtFront, readRedStreak } from "./trunk-fix-jump.ts";
import { extractTrunkFixDeclaration, jumpDecision, TRUNK_FIX_POLICY, type JumpResult } from "./trunk-fix-policy.ts";

export const defaultSleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export type JumpSeams = { run?: Run; sleep: typeof defaultSleep; log: (line: string) => void; error: (line: string) => void; };
type ArmOutcome = { outcome: { armed: boolean; reason: string; }; jumpFailure: string | null; };

/**
 * THE ARM STEP WITH THE JUMP IN FRONT OF IT: a PR whose body carries the marker and is GRANTED gets the front seat
 * where the ordinary path would have armed it at the back; every other PR takes the ordinary path with NOT ONE
 * extra call (an unmarked PR costs a regex). `jumpFailure` is set only when a granted jump is not confirmed at
 * the front, and is what turns the exit code to `JUMP_UNCONFIRMED`.
 * @param target the pull request
 * @param target.number its number
 * @param target.repo the repository it lives in
 * @param target.prBody its body, or null
 * @param seams the runner, the wait and the lines a refusal is said through
 * @param seams.run the caller's `gh` runner, or absent when the code host runs it
 * @param seams.sleep the wait between attempts
 * @param seams.log the seam a line is said through
 * @param seams.error the seam a refused line is said through
 */
export function armOrJump({ number, repo, prBody }: { number: string; repo: string; prBody: string | null; }, seams: JumpSeams): ArmOutcome {
  const decision = jumpDecisionFor({ repo, prBody, run: seams.run, error: seams.error });
  if (!decision.marked) return armOrdinary({ number, repo }, seams);
  seams.log(`arm-pr: #${number} declares ${TRUNK_FIX_POLICY.marker} -- jump ${decision.grant ? "GRANTED" : "REFUSED"}: ${decision.reason}`);
  if (!decision.grant) return armOrdinary({ number, repo }, seams);
  return armAfterJump({ number, repo }, seams);
}

function armOrdinary(target: { number: string; repo: string; }, seams: JumpSeams): ArmOutcome {
  return { outcome: armMerge(target, { run: seams.run, sleep: seams.sleep, error: seams.error }), jumpFailure: null };
}

function armAfterJump({ number, repo }: { number: string; repo: string; }, seams: JumpSeams): ArmOutcome {
  const jump = enqueueAtFront({ number, repo, run: seams.run });
  seams.log(`arm-pr: jump for #${number} -- ${jump.kind}: ${jump.why}`);
  if (jump.kind === "not-jumped") return armOrdinary({ number, repo }, seams);
  return jumpedOutcome(number, jump);
}

function jumpedOutcome(number: string, jump: JumpResult): ArmOutcome {
  const front = jump.kind === "front";
  return { outcome: { armed: true, reason: `${front ? "enqueued at the front of the merge queue" : "queued, front seat NOT confirmed"} (${jump.why})` },
    jumpFailure: front ? null : `JUMP NOT CONFIRMED for #${number}: ${jump.why}. The PR may be queued; it is not known to be first.` };
}

function jumpDecisionFor({ repo, prBody, run, error }: { repo: string; prBody: string | null; run?: Run; error: (line: string) => void; }): ReturnType<typeof jumpDecision> {
  const declaration = extractTrunkFixDeclaration(prBody);
  const streak = declaration.kind === "fixes-trunk" ? readRedStreak({ repo, shas: declaration.shas, run, error }) : null;
  return jumpDecision(declaration, streak);
}

/**
 * Enable auto-merge -- AND VERIFY THE OUTCOME FROM THE PR'S STATE, NEVER FROM `gh`'s EXIT CODE (#1022).
 *
 * This file's own tests already pin the mirror of this for DISARMING: *"`gh pr merge --disable-auto`
 * returns success on a PR that is already merging, having changed nothing"* -- so disarming is read from
 * the state because the exit code lies about SUCCESS. Arming was still read from the exit code, which lies
 * about FAILURE. One half of the class was fixed and the other was not, and the unfixed half is what made
 * a correctly merged PR carry a red check.
 *
 * #2046: AND `MERGED`/`CLOSED` WERE ONLY TWO OF THE STATES IN WHICH THERE IS NOTHING LEFT TO ARM. The third
 * is the one a busy queue spends most of its time in, and `waitForSettled` reads it as `OPEN` five times in
 * a row. Measured on #2044, run 35799243526: one `ready_for_review` event, whose `sweep` and `arm` jobs
 * raced; `sweep` armed at 23:49:40.69Z, `arm` was refused at 23:49:50.72Z with `Auto merge is already
 * enabled`, and the PR read `{isInMergeQueue: true, mergeQueueEntry: {position: 1}, state: "OPEN"}` while
 * the red check stood. `arm` went red on a pull request that was correctly armed by its own run.
 *
 * THE SETTLED POLL STILL GOES FIRST, and its ten seconds are not a cost here but a help: the armed read
 * that follows is a SINGLE read with no retry, and it can afford to be because the queue entry was created
 * by the very mutation that refused ours -- the winner's write had already landed when our call was
 * refused, and the settle budget has since given the API the same slack #1306 measured it needing.
 *
 * A failure on a PR that is demonstrably neither settled NOR armed is re-thrown unchanged: an un-armed PR
 * nobody merged is a real fault, and swallowing it would turn this fix into "ignore the error".
 * @param target the pull request
 * @param target.number its number
 * @param target.repo the repository it lives in
 * @param deps the seams a test replaces
 * @param deps.run the caller's `gh` runner, or absent when the code host runs it
 * @param deps.sleep the wait between attempts
 * @param deps.attempts how many times the state is read
 * @param deps.intervalMs the wait between those reads
 * @param deps.error the seam a failure is said through
 */
export function armMerge({ number, repo }: { number: string; repo: string; }, deps: {
    run?: Run; sleep?: typeof defaultSleep; attempts?: number; intervalMs?: number;
    error?: (line: string) => void;
} = {}): { armed: boolean; reason: string; } {
  const { run, ...seams } = deps;
  return reads.armMergeOf({ number, repo, run }, seams);
}
