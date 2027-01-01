// @ts-check
/** module: the reviewers' asks of the set the replay scores (HEY-622): which are replayed, each with its plan's decisions and the person's answer, and why any other is left out. The collector's reads are handed in. */
import type { ReviewCase } from "../decisions/auto-answer-replay.types.ts";
import { planDecisionsOf } from "../plan-claims/plan-decisions.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readCurrentPlanText } from "../pool-ticket-text/pool-ticket-text.ts";
import { answerToReview, bodyAt, firstAsks } from "./past-cases.ts";
import type { BodyRead, PastAnswer, PlanOf, PostedAsk } from "./past-cases.types.ts";
import type { AnsweredAsk, AskOutcome, ReviewAsk, ReviewCases, ReviewReads } from "./past-review-cases.types.ts";
import { REVIEWER_VERDICT_LABEL } from "./review-prompt.ts";

/**
 * Each of `asks`, repeats of one question taken as one, as a case to replay, or left out with why: one that cannot be read leaves only itself out, never the whole set.
 * @param asks the reviewer's asks, as posted
 * @param reads what the collector reads them against
 */
export async function reviewCasesOf(asks: readonly PostedAsk[], reads: ReviewReads): Promise<ReviewCases> {
  const outcomes: AskOutcome[] = [];
  const firsts = await firstReviewAsks(asks, reads.context);
  for (const ask of firsts) outcomes.push(await outcomeOf(ask, reads));
  return {
    cases: outcomes.flatMap((each) => ("replayed" in each ? [each.replayed] : [])),
    left: outcomes.flatMap((each) => ("replayed" in each ? [] : [each.left])),
  };
}

/** The first ask of each question among `asks`, with what its plan, read through `context`, says. */
async function firstReviewAsks(asks: readonly PostedAsk[], context: PoolContext): Promise<readonly ReviewAsk[]> {
  const plans = await currentPlansOf(context, asks.map(({ ticket }) => ticket));
  const decisionsOf: PlanOf = (key) => {
    const plan = plans.get(key);
    return plan ? planDecisionsOf(plan) : null;
  };
  return firstAsks(asks, decisionsOf).map((posted) => ({ posted, isPlanRead: plans.get(posted.ticket) !== null, planDecisions: decisionsOf(posted.ticket) }));
}

/** Each of `keys`' current plan, read through `context` as the live gate reads it, or null when this host holds none it can read. */
async function currentPlansOf(context: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
  const plans = new Map<string, string | null>();
  const once = new Set(keys);
  for (const key of once) plans.set(key, await currentPlanOrNull(context, key));
  return plans;
}

async function currentPlanOrNull(context: PoolContext, key: string): Promise<string | null> {
  try {
    return await readCurrentPlanText(context, key);
  } catch {
    return null;
  }
}

async function outcomeOf(ask: ReviewAsk, reads: ReviewReads): Promise<AskOutcome> {
  const answered = await answeredAsk(ask, reads);
  if (typeof answered === "string") return leftOut(ask.posted, answered);
  const stood = await reads.sourcesThen(ask.posted);
  return "left" in stood ? leftOut(ask.posted, stood.left) : { replayed: caseOf({ ...ask, ...answered, stood }, reads.pullBody(ask.posted.url)) };
}

const leftOut = ({ ticket }: PostedAsk, why: string): AskOutcome => ({ left: { ticket, kind: "review", why } });

/**
 * The person's answer to the ask, or why it is left out.
 * @param ask the ask, with whether its plan could be read
 * @param ask.posted the ask as posted
 * @param ask.isPlanRead whether this host holds a readable plan of its ticket
 * @param reads what the ask is read against
 */
async function answeredAsk({ posted, isPlanRead }: ReviewAsk, reads: ReviewReads): Promise<PastAnswer | string> {
  const ticket = await reads.ticketOf(posted.ticket);
  if (ticket === null) return "the ticket cannot be read";
  if (!isPlanRead) return "the plan cannot be read: this host holds no readable plan file for the ticket";
  return answerToReview(ticket.description, posted, reads.sessions) ?? "no answer of a person's can be told from the ticket's Decisions or the session's queue";
}

/**
 * The case of an answered ask: its sources are the verdict, the pull request's description as it read then, when it had one, and what stood then.
 * @param ask the answered ask
 * @param ask.posted the ask as posted
 * @param ask.planDecisions its plan's decisions
 * @param ask.answer the person's answer
 * @param ask.stood the ticket and sources as they stood
 * @param pull the pull request's description
 * @param pull.body the description now
 * @param pull.edits its edits
 */
function caseOf({ posted, planDecisions, answer, stood }: AnsweredAsk, { body, edits }: BodyRead): ReviewCase {
  const { ticket, url, at, verdict } = posted;
  const extra = [{ label: REVIEWER_VERDICT_LABEL, url, text: verdict }, { label: "the pull request's description", url, text: bodyAt(body, edits, at) }];
  return {
    kind: "review", ticket, askedAt: new Date(at).toISOString(), url, verdict, planDecisions, personAnswer: answer,
    description: stood.description, sources: [...extra.filter(({ text }) => text.trim() !== ""), ...stood.sources],
  };
}
