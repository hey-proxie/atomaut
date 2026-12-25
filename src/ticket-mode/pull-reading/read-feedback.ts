// @ts-check
/**
 * The one read of a pull request's feedback that feeds the board: the accounts whose feedback is not the worker's to answer, the review comments the card names (`tickets.reviewComments`, code host contract 4.2), and the notices that are no
 * feedback. Every caller whose read reaches the board reads through here, so none can leave out the review comments and lose the card's clause for them. A caller that deliberately reads with neither says so where it calls the code host.
 *
 * @module
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { isNotice } from "./board-notices.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

type Ctx = Pick<PoolContext, "codeHost" | "feedbackIgnores" | "settings">;

/** One thing an account said or ruled on a pull request: who, and when (ms). */
type Said = Readonly<{ author: string; at: number }>;

/** The review states that are feedback: an approval asks for nothing. */
const FEEDBACK_STATES: ReadonlySet<string> = new Set(["COMMENTED", "CHANGES_REQUESTED"]);

/**
 * The feedback on the pull request at `url`, leaving out what `self` and the reviewer wrote and the notices (HEY-327), with the review comment the host file names at its head, or null for "could not ask". `ctx` is the pool.
 */
export async function readFeedbackOf(ctx: Ctx, url: string, self: string): Promise<PullFeedback | null> {
  const read = await ctx.codeHost.readPullFeedback(url, self, { alsoIgnore: ctx.feedbackIgnores, reviewComments: ctx.settings.reviewComments });
  if (read === null || read.feedbackAt === null) return read;
  const { feedbackAt } = read;
  const without = await attemptAsync(() => withoutNotices(ctx, url, { ...read, feedbackAt }));
  return without.ok ? without.value : read;
}

/**
 * `read` of the pull request at `url` with `feedbackAt` and `authors` taken from the feedback that is not a notice, when what is newest is one. Unchanged when it is not, or when the host cannot say: a doubt costs a round and never hides
 * feedback. The text is only classified. `ctx` is the pool.
 */
async function withoutNotices(ctx: Ctx, url: string, read: PullFeedback & { feedbackAt: number }): Promise<PullFeedback> {
  const { authors, feedbackAt } = read;
  const newest = await ctx.codeHost.readReplies?.(url, { since: feedbackAt - 1, authors });
  if (!newest?.some((reply) => reply.at === feedbackAt && isNotice(reply.text))) return read;
  const asked = await feedbackNotNotice(ctx, url, authors);
  if (asked === null) return read;
  const latest = [...asked].sort((a, b) => b.at - a.at);
  return { ...read, feedbackAt: latest[0]?.at ?? null, authors: [...new Set(latest.map(({ author }) => author))] };
}

/**
 * What `authors` said on the pull request at `url` that is not a notice, or null when the host of `ctx` cannot say. The record adds what `readReplies` leaves out: a review with no text, and one that requests changes. A reply that is also a
 * record's review or comment is listed twice, which changes neither the newest time nor the authors.
 */
async function feedbackNotNotice(ctx: Ctx, url: string, authors: readonly string[]): Promise<Said[] | null> {
  const replies = await ctx.codeHost.readReplies?.(url, { since: 0, authors });
  const record = await ctx.codeHost.readPullRecord?.(url);
  if (!replies || !record) return null;
  const reviews = record.reviews.filter(({ state, body }) => FEEDBACK_STATES.has(state) && (state === "CHANGES_REQUESTED" || !isNotice(body)));
  const comments = record.inlineComments.filter(({ body }) => !isNotice(body));
  const recorded = [...reviews, ...comments].filter(({ author }) => authors.includes(author)).map(({ author, at }) => ({ author, at: Date.parse(at) }));
  return [...replies.filter(({ text }) => !isNotice(text)), ...recorded];
}
