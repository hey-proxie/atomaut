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
import type { FeedbackContext, FeedbackRead, Said } from "./read-feedback.types.ts";

/** The review states that are feedback: an approval asks for nothing. */
const FEEDBACK_STATES: ReadonlySet<string> = new Set(["COMMENTED", "CHANGES_REQUESTED"]);

/**
 * The feedback on the pull request at `url`, leaving out what `self` and the reviewer wrote and the notices (HEY-327), with the review comment the host file names at its head, or null for "could not ask".
 * @param context the pool, with the code host, the accounts to ignore and the settings
 * @param url the pull request's address
 * @param self the login of the worker's own account
 */
export async function readFeedbackOf(context: FeedbackContext, url: string, self: string): Promise<PullFeedback | null> {
  const read = await context.codeHost.readPullFeedback(url, self, { alsoIgnore: context.feedbackIgnores, reviewComments: context.settings.reviewComments });
  if (read === null || read.feedbackAt === null) return read;
  const { feedbackAt } = read;
  const without = await attemptAsync(() => withoutNotices(context, url, { ...read, feedbackAt }));
  return without.ok ? without.value : read;
}

/**
 * `read` of the pull request at `url` with `feedbackAt` and `authors` taken from the feedback that is not a notice, when what is newest is one. Unchanged when it is not, or when the host cannot say: a doubt costs a round and never hides
 * feedback. The text is only classified.
 * @param context the pool, with the code host
 * @param url the pull request's address
 * @param read the feedback as the first read gave it, with its newest time
 */
async function withoutNotices(context: FeedbackContext, url: string, read: FeedbackRead): Promise<PullFeedback> {
  const { authors, feedbackAt } = read;
  const newest = await context.codeHost.readReplies?.(url, { since: feedbackAt - 1, authors });
  if (!newest?.some((reply) => reply.at === feedbackAt && isNotice(reply.text))) return read;
  const asked = await feedbackNotNotice(context, url, authors);
  if (asked === null) return read;
  const latest = asked.toSorted((a, b) => b.at - a.at);
  return { ...read, feedbackAt: latest[0]?.at ?? null, authors: [...new Set(latest.map(({ author }) => author))] };
}

/**
 * What `authors` said on the pull request at `url` that is not a notice, or null when the host of `context` cannot say. The record adds what `readReplies` leaves out: a review with no text, and one that requests changes. A reply that is also a
 * record's review or comment is listed twice, which changes neither the newest time nor the authors.
 * @param context the pool, with the code host
 * @param url the pull request's address
 * @param authors the logins whose feedback is read
 */
async function feedbackNotNotice(context: FeedbackContext, url: string, authors: readonly string[]): Promise<Said[] | null> {
  const replies = await context.codeHost.readReplies?.(url, { since: 0, authors });
  const record = await context.codeHost.readPullRecord?.(url);
  if (!replies || !record) return null;
  const reviews = record.reviews.filter(({ state, body }) => FEEDBACK_STATES.has(state) && (state === "CHANGES_REQUESTED" || !isNotice(body)));
  const comments = record.inlineComments.filter(({ body }) => !isNotice(body));
  const recorded = [...reviews, ...comments].filter(({ author }) => authors.includes(author)).map(({ author, at }) => ({ author, at: Date.parse(at) }));
  return [...replies.filter(({ text }) => !isNotice(text)), ...recorded];
}
