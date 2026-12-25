// @ts-check
/**
 * module: whether a feedback round that ended `reviewed` answered the reviewer's block, from what was read of its pull requests (HEY-83) -- PURE
 *
 * ON A11-583 A WORKER THAT COULD NOT MEET A FINDING WROTE `reviewed` A MINUTE INTO ITS ROUND, with no push and no reply. The board ended the run on that word, and the pull request sat with changes requested and green checks until a person
 * noticed. So the worker's word is checked: a block from before the round that still stands at the head, with no reply to it, is a round that stopped.
 */
import { pullLabel } from "../board-view/pull-label.ts";
import { isCapPlanner } from "../queue/queue-cap.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { quotedFinding } from "../queue/queue-finding-rounds.ts";

/** A pull request the reviewer blocks at its head, as it was read when the round ended. */
export type BlockedPull = Readonly<{
  url: string;
  head: string;
  /** When the reviewer's block at the head was posted. */
  blockedAt: number;
  /** The review's text, or null when the host gave none. */
  review: string | null;
  /** The replies to the block, one that disputes a decision included, since the reviewer judges it first (HEY-277): those the worker's account or a person the org declares posted since it, in this round or before it. */
  replies: number;
  /** Whether the reviewer has something new to look at, or is looking: the description or the ticket's Decisions changed since its last look, or a re-review is under way. */
  isReviewerLookingAgain: boolean;
  /** Whether the head holds a stand-off (A11-290) with a route left to it: that goes to a deciding agent or the worker, and ends with a person of its own. */
  standingOff: boolean;
}>;

/**
 * Whether `entry`'s round answers feedback, so its `reviewed` is checked: one the board started on new feedback or a change of the Decisions, or one a person asked for. The round-cap and stand-off planners' rounds are not, since they
 * decide and change nothing, and neither is a stand-off's worker round: the Stop hook refuses one that changes nothing. PURE.
 */
export const answersFeedback = (entry: Entry): boolean => (entry.feedback !== undefined || entry.asked === true || entry.decisions === true)
  && !isCapPlanner(entry) && entry.standoff?.stage !== "planner" && entry.standoff?.stage !== "worker";

/** The pull requests of `blocked` the round that started at `startedAt` did nothing for: no new block, so no new push, and no reply or other answer. PURE. */
export const unanswered = (blocked: readonly BlockedPull[], startedAt: number): readonly BlockedPull[] =>
  blocked.filter(({ blockedAt, replies, isReviewerLookingAgain, standingOff }) => blockedAt < startedAt && replies === 0 && !isReviewerLookingAgain && !standingOff);

/** Why the run whose round did nothing for `pulls` is a person's: each pull request with its head, and the finding that stands on it. PURE. */
export const stoppedRoundReason = (pulls: readonly BlockedPull[]): string => pulls.map(({ url, head, review }) =>
  `The feedback round ended with no new push and no reply, and the reviewer still requests changes on ${pullLabel(url)} at \`${head.slice(0, 8)}\`.${review === null ? "" : `\n\n${quotedFinding(review)}`}`).join("\n\n");

/** Why the round that started at `startedAt` is a person's, from the `blocked` pull requests it left: those it did nothing for. Null when it answered them all. PURE. */
export function stoppedRoundStop(blocked: readonly BlockedPull[], startedAt: number): string | null {
  const idle = unanswered(blocked, startedAt);
  return idle.length === 0 ? null : stoppedRoundReason(idle);
}
