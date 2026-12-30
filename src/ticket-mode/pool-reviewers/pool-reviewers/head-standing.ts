// @ts-check
/** What the pool knows of a blocked head: whether it is blocked unseen, and whether anything answers it since. */
import { hasDecisionsSection } from "../../decisions/ticket-decisions.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { isReviewPostedAt } from "../../reviewer-port/reviewer-port.ts";
import { refreshTicketText } from "../pool-held-text.ts";
import { bodyChangeSince, decisionsLookOf } from "../rereview-starts/answers-since.ts";
import type { ReviewedHead } from "../reviewer-start-attempts.types.ts";
import { isReviewBlocked } from "../reviewer-start-attempts/head-holds.ts";
import { decisionsChangeSince } from "../reviewer-start-attempts/rereview-brief.ts";
import { hasWrittenVerdictSinceStart, shouldKeepBlock } from "../unposted-verdicts/blocked-review.ts";

/**
 * Keeps the word of the reviewer of the head of `on` that it can give no verdict (HEY-275) when no sweep has seen it yet, and answers whether the head is blocked. For the pass after a restart, which would take that reviewer for a lost one: one still at work may yet
 * give a verdict. A verdict file written since the reviewer started wins, and is the pass's to post.
 */
export async function keepUnseenBlock(on: ReviewedHead): Promise<boolean> {
  const { ctx: context, reviewer, url, state } = on;
  if (isReviewBlocked(context, url, state.head)) return true;
  if (await hasWrittenVerdictSinceStart(on) || await reviewer.settled({ pr: url, head: state.head }) === "working") return false;
  const look = context.reviewerMemory.looks.get(`${url}@${state.head}`);
  return shouldKeepBlock(on, look !== undefined && isReviewPostedAt(state.reviews, state.head) ? { since: look.at } : {});
}

/**
 * Whether the ticket's Decisions changed since the reviewer of the head of `state`, the pull request at `url` in the pool `ctx`, was last briefed (HEY-207), the ticket read from the tracker first: `unknown` when no look says which it was given and the ticket states some, so
 * the change cannot be told.
  * @param context The pool context.
 */
export async function decisionsSinceReview(context: PoolContext, url: string, state: ReviewState): Promise<"changed" | "unchanged" | "unknown"> {
  const holder = heldBy(context, url);
  if (holder === undefined) return "unchanged";
  await refreshTicketText(context, holder.ticket.key);
  const held = heldBy(context, url);
  const look = decisionsLookOf(context, url, state);
  if (look?.decisions === undefined) return hasDecisionsSection(held?.ticket.description) ? "unknown" : "unchanged";
  return decisionsChangeSince(look, held).length > 0 ? "changed" : "unchanged";
}

/**
 * Whether the reviewer has something new to look at for the block at the head of `state`, or is looking (A11-235, A11-250): the description or the ticket's Decisions read differently from its last look, or a re-review is under way. `ctx` is the pool and
 * `url` the pull request.
  * @param context The pool context.
 */
export function isReviewerLookingAgain(context: PoolContext, url: string, state: ReviewState): boolean {
  const look = context.reviewerMemory.looks.get(`${url}@${state.head}`);
  const read = context.pullReads.get(url);
  return (read?.rereview === true && read.head === state.head) || bodyChangeSince(look, state).length > 0 || decisionsChangeSince(decisionsLookOf(context, url, state), heldBy(context, url)).length > 0;
}
