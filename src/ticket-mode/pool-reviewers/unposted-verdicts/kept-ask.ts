// @ts-check
/** The verdict the door would not post: the request for a decision kept for a person, and a refusal over an earlier block. */
import { reviewVerdict as verdictOfText } from "../../../review/review-verdict.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { wasRefusedNotConvincedSince } from "../../pool/standoff/pool-standoff.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import { earlierBlock } from "../../reviewer-port/reviewer-port.ts";
import { isAnswered, keptAskSince, sessionAnswersSince } from "../rereview-starts/answers-since.ts";
import type { AnsweredBy, Answers, ReviewedHead } from "../reviewer-start-attempts.types.ts";
import { rememberReviewers } from "../reviewer-start-attempts/memory-file.ts";
import { decisionsChangeSince } from "../reviewer-start-attempts/rereview-brief.ts";

/**
 * Whether the verdict of the head of `state`, the pull request at `url`, is refused over the block of `reviewer` at an earlier commit (HEY-250), recorded already (`refusedOver`) or still only in the door's copy of a reviewer that has ended, in the
 * pool `context`. Posting it again, or starting another reviewer, would be refused the same way. A block that is dismissed ends it. No attempt can post it, so the caller keeps none, one an older board scheduled included.
 */
export async function isRefusedOverEarlier({ ctx: context, reviewer, url, state }: ReviewedHead): Promise<boolean> {
  const look = context.reviewerMemory.looks.get(`${url}@${state.head}`);
  if (look === undefined || earlierBlock(state.reviews, state.head) === null) return false;
  if (look.refusedOver !== undefined) return true;
  const ref = { pr: url, head: state.head };
  return await reviewer.settled(ref) !== "working" && await wasRefusedNotConvincedSince(reviewer, ref, look.at);
}

/** Whether the head `key` of `url`, in the pool `context`, waits on a person's answer to a verdict the door would not post (HEY-82): posting it again, or starting another reviewer, would only ask the same until the ticket's Decisions change or the session answers the ask (HEY-146). */
export function isAwaitingAnswer(context: PoolContext, url: string, key: string): boolean {
  const look = context.reviewerMemory.looks.get(key);
  return look?.asked !== undefined && !isAnswered(keptAskAnswer(context, url, look));
}

/**
 * What a person has answered the verdict the door would not post, kept on `look` (HEY-146), the same two ways as a posted one: a change to the ticket's Decisions since the look, and an answer of the run's batch from its session, newer than the ask (`keptAskSince`).
 * Nothing for a look with no kept ask, and the answers file is not read for one. `url` is the pull request, in the pool `context`.
 */
export function keptAskAnswer(context: PoolContext, url: string, look: Look | undefined): Pick<AnsweredBy, "decided" | "session"> {
  const since = keptAskSince(look);
  if (since === undefined) return { decided: [], session: [] };
  const held = heldBy(context, url);
  return { decided: decisionsChangeSince(look, held), session: held === undefined ? [] : sessionAnswersSince(context, held, since) };
}

/** What a retry of the first review of the head `key` of `url`, in the pool `context`, tells its fresh reviewer: what answered the ask the door refused for that head, as an answer to a block, or undefined when nothing has (HEY-146). */
export function answersToKeptAsk(context: PoolContext, url: string, key: string): Answers | undefined {
  const answer = keptAskAnswer(context, url, context.reviewerMemory.looks.get(key));
  return isAnswered(answer) ? { ...answer, changed: [], amended: [], replies: [], askedDecision: false } : undefined;
}

/** Keeps on the look of the head `key`, in the pool `context`, the verdict `text` the door would not post, when it is a `needs a decision` (HEY-82), and when it was kept (HEY-146): the card reads it from there, and the next start's look drops both. */
export function keepRefusedAsk(context: PoolContext, key: string, text: string): void {
  const look = context.reviewerMemory.looks.get(key);
  if (look === undefined || look.asked === text || verdictOfText(text).verdict !== "needs-decision") return;
  context.reviewerMemory.looks.set(key, { ...look, asked: text, askedAt: context.now() });
  rememberReviewers(context);
}
