// @ts-check
/** The replies to a review, as a re-review quotes them. */
import type { Reply } from "../../../plugins/contracts/code-host/review.types.ts";
import type { ReviewerReply } from "../../../plugins/contracts/reviewer.types.ts";
import { log } from "../../pool/pool-state.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { replyAuthorsOf } from "../../reviewer-port/reviewer-port.ts";
import { isBoardsOwnComment } from "../../round-limits/standoff-words.ts";
import type { ReviewedHead } from "../reviewer-start-attempts.types.ts";
import type { RepliesAfterQuery, ReplyQuery } from "./replies.types.ts";

/**
 * The pull request's replies to the review after `since`, as a re-review quotes them, or null when they could not be read. The board's own record of a refused re-review is a comment of its account, and answers nothing (A11-290).
 *
 * @param on the pull request's address and head, in the pool `context`
 * @param since the time the replies must be newer than
 */
export async function repliesToQuote(on: ReviewedHead, since: number): Promise<readonly ReviewerReply[] | null> {
  const { ctx: context, url, state } = on;
  const replies = await repliesAfter({ ctx: context, url, key: `${url}@${state.head}`, since });
  return replies?.filter(({ text }) => !isBoardsOwnComment(text)).map(({ author, url: where, text }) => ({ author, url: where, text })) ?? null;
}

/**
 * The replies to the reviewer's block, posted after it by the board's own account or a person the org declares (`replyAuthorsOf`), or null when they could not be asked: the account the board acts
 * as cannot be read, or the code host does not answer. Null is never "no reply", so the head is asked about again on the next look; it is said once. A code host of contract 1.1 has no replies to read, so none are quoted and no re-review is asked.
 * @param query what the replies are asked of
 * @param query.ctx the pool
 * @param query.url the pull request's address
 * @param query.key the `url@head` the replies are for
 * @param query.since the time the replies must be newer than
 */
export async function repliesAfter(query: RepliesAfterQuery): Promise<readonly Reply[] | null> {
  const { ctx: context, url, since } = query;
  if (typeof context.codeHost.readReplies !== "function") {
    sayNoReplies(query, "the code host does not read replies");
    return null;
  }
  const login = await ownLoginFor(query);
  if (login === null) return null;
  return noteRepliesRead(query, await context.codeHost.readReplies(url, { since, authors: replyAuthorsOf(login) }));
}

async function ownLoginFor(query: ReplyQuery): Promise<string | null> {
  const { ctx: context } = query;
  context.ownLogin.value ??= await context.codeHost.readOwnLogin();
  if (context.ownLogin.value === null) noteRepliesUnread(query, "the account the board acts as could not be read");
  return context.ownLogin.value;
}

function noteRepliesRead(query: ReplyQuery, replies: readonly Reply[] | null): readonly Reply[] | null {
  if (replies === null) noteRepliesUnread(query, "its replies could not be read");
  else readAnswered(query.ctx, `replies ${query.url}`);
  return replies;
}

/** Tells the rule of repeated reads of `context` that the replies of the pull request at `url` could not be read, and `why`. */
function noteRepliesUnread({ ctx: context, url }: ReplyQuery, why: string): void {
  readMissed(context, { key: `replies ${url}`, service: "github", words: `${url}: ${why}, so a reply to its review is not looked for; the next look asks again`, undone: "replies to reviews are not looked for" });
}

function sayNoReplies({ ctx: context, url, key }: ReplyQuery, why: string): void {
  const unasked = `${key}#replies`;
  if (context.refusedHeads.has(unasked)) return;
  context.refusedHeads.add(unasked);
  log(`${url}: ${why}, so a reply to its review is not looked for; the next look asks again`);
}
