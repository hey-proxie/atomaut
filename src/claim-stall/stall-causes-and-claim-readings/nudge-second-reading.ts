/** The second reading of a remembered nudge: a nudge nothing has moved since, released once it was delivered and a full interval has passed. */

import { STALL_INTERVAL_MS, STALL_UNTOLD_RELEASE_MS } from "./stall-constants.ts";
import { latest } from "./claim-dating.ts";
import type { ClaimFacts, Reading, ReadingContext } from "./claim-types.types.ts";

/**
 * The second reading of a REMEMBERED nudge, for a claim the clock called quiet-but-fine. The worktree is read HERE and only here: a row with no
 * nudge outstanding that is plainly moving costs no `git status` (`work-gate-claim-stalled.test.ts` pins it), and the overlay must not change that.
 * @param facts what the claim record and the row say
 * @param context the reading's context: the clock, the nudge and the restart time
 */
export function rememberedNudge(facts: ClaimFacts, context: ReadingContext): Reading | null {
  const lastMoveAt = (latest([facts.claimedAt, facts.comment, facts.commit(), facts.push(), context.restartAt, facts.file()]) as number);
  return secondReading(facts, context, lastMoveAt);
}

/**
 * THE SECOND READING: a nudge nothing has moved since. A move after the nudge, or a restart after it, is not "nothing", and the answer is then `null`.
 * IT IS FAIR ONLY TO A HOLDER THAT WAS TOLD: the grace runs from the nudge's DELIVERY, and a nudge that never reached its holder (working, out of
 * allowance, gone) releases after `STALL_UNTOLD_RELEASE_MS` from the nudge instead -- the work is kept either way. A holder with an OPEN PULL
 * REQUEST is never released by THIS reading (#2999): the release closes a spare's workspace, and a pull request whose author was closed under it is an
 * ownerless one -- so it stays `nudged` here. It is nudged again and, after {@link MAX_UNANSWERED_NUDGES} that nothing answered, released, by
 * {@link unansweredNudges} (agent-org#743), which the overlay asks instead of this for such a holder.
 * @param facts what the claim record and the row say
 * @param context the reading's context: the clock, the nudge and the interval
 * @param lastMoveAt the last move the claim has, from the clock or the worktree
 */
export function secondReading(facts: ClaimFacts, context: ReadingContext, lastMoveAt: number): Reading | null {
  if (context.nudge === null || context.nudge.nudgedAt <= lastMoveAt) return null;
  const interval = context.intervalMs ?? STALL_INTERVAL_MS;
  const { nudgedAt, deliveredAt } = context.nudge;
  const isIdle = context.nudge.idle === true;
  const isTold = deliveredAt !== null && context.now - deliveredAt >= interval;
  const isStalled = facts.openPrs === 0 && (isTold || (deliveredAt === null && context.now - nudgedAt >= STALL_UNTOLD_RELEASE_MS));
  if (isStalled) {
    return { kind: "release", why: "stalled", lastMoveAt, idleMs: context.now - lastMoveAt, nudgedAt, ...(isIdle ? { idle: isIdle } : {}) };
  }
  return { kind: "nudged", nudgedAt, deliveredAt, lastMoveAt, ...(isIdle ? { idle: isIdle } : {}) };
}
