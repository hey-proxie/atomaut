// @ts-check
/**
 * module: whether a feedback round that ended `reviewed` answered the reviewer's block, from what was read of its pull requests (HEY-83) -- PURE
 *
 * ON A11-583 A WORKER THAT COULD NOT MEET A FINDING WROTE `reviewed` A MINUTE INTO ITS ROUND, with no push and no reply. The board ended the run on that word, and the pull request sat with changes requested and green checks until a person
 * noticed. So the worker's word is checked: a block from before the round that still stands at the head, with no reply to it, is a round that stopped.
 */
import { pullLabel } from "./board-view/pull-label.ts";
import { isCapPlanner } from "./queue/queue-cap.ts";
import type { Entry } from "./queue/queue-entries-and-outcomes.ts";
import { quotedFinding } from "./queue/queue-finding-rounds.ts";

/** A reply that disputes a decision: the line it says so in, and the comment's link. */
export type Dispute = Readonly<{ line: string; url: string }>;

/** What a round that stopped is, to the board: the reason, and the item of the escalation list it names (absent for a round that did nothing). */
export type RoundStop = Readonly<{ reason: string; escalation?: "contradicts" }>;

/** A blocked pull request whose newest reply disputes a decision. */
type DisputedPull = BlockedPull & Readonly<{ dispute: Dispute }>;

/** The longest a dispute's line is quoted: the line is on the reason's first line, and a worker can write a long one. */
const DISPUTE_LINE_MAX = 600;

/** A pull request the reviewer blocks at its head, as it was read when the round ended. */
export type BlockedPull = Readonly<{
  url: string;
  head: string;
  /** When the reviewer's block at the head was posted. */
  blockedAt: number;
  /** The review's text, or null when the host gave none. */
  review: string | null;
  /** The replies to the block: those the worker's account or a person the org declares posted since it, in this round or before it. */
  replies: number;
  /** The newest reply since the block, when it disputes a decision (HEY-245): the worker has asked for a decision, which a person owes. Absent when the newest reply answers or there is none. */
  dispute?: Dispute;
  /** Whether the reviewer has something new to look at, or is looking: the description or the ticket's Decisions changed since its last look, or a re-review is under way. */
  reviewerLooksAgain: boolean;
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
  blocked.filter(({ blockedAt, replies, reviewerLooksAgain, standingOff }) => blockedAt < startedAt && replies === 0 && !reviewerLooksAgain && !standingOff);

/** Why the run whose round did nothing for `pulls` is a person's: each pull request with its head, and the finding that stands on it. PURE. */
export const stoppedRoundReason = (pulls: readonly BlockedPull[]): string => pulls.map(({ url, head, review }) =>
  `The feedback round ended with no new push and no reply, and the reviewer still requests changes on ${pullLabel(url)} at \`${head.slice(0, 8)}\`.${review === null ? "" : `\n\n${quotedFinding(review)}`}`).join("\n\n");

/** The pull requests of `blocked` whose block is from before the round that started at `startedAt` and whose newest reply disputes a decision, none of them held by a stand-off, which has its own deciding agent. PURE. */
export const disputed = (blocked: readonly BlockedPull[], startedAt: number): readonly DisputedPull[] =>
  blocked.filter((pull): pull is DisputedPull => pull.blockedAt < startedAt && pull.dispute !== undefined && !pull.standingOff);

/** The words that ask a person for the decision the worker's `dispute` leaves on the pull request `url` at `head`: its line, the comment, and the reviewer's `review`, when the host gave its text. PURE. */
const disputeReason = ({ url, head, review, dispute }: DisputedPull): string => {
  const line = dispute.line.length > DISPUTE_LINE_MAX ? `${dispute.line.slice(0, DISPUTE_LINE_MAX)}…` : dispute.line;
  return `The worker asks for a decision on ${pullLabel(url)} at \`${head.slice(0, 8)}\`: ${line}\n\nIts reply: ${dispute.url}${review === null ? "" : `\n\n${quotedFinding(review)}`}`;
};

/**
 * Why the round that started at `startedAt` is a person's, from the `blocked` pull requests it left: those whose worker disputed a decision come first, under `contradicts`, then those it did nothing for. Null when it is none. PURE.
 */
export function stoppedRoundStop(blocked: readonly BlockedPull[], startedAt: number): RoundStop | null {
  const asked = disputed(blocked, startedAt).map(disputeReason);
  const idle = unanswered(blocked, startedAt);
  if (asked.length === 0) return idle.length === 0 ? null : { reason: stoppedRoundReason(idle) };
  return { reason: [...asked, ...(idle.length === 0 ? [] : [stoppedRoundReason(idle)])].join("\n\n"), escalation: "contradicts" };
}
