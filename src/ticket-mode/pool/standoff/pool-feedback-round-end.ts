// @ts-check
/** module: the reads of a feedback round's pull requests -- whether the round answered the reviewer's block as it ended, and the findings a round about to start answers (HEY-83) */
import { attemptAsync } from "../../../lib/attempt.ts";
import { isStandoffOf } from "../../board-view/pull-reviews/stale-block.ts";
import { lostLine } from "../../outside-calls/outage-lines.ts";
import { isReviewerLookingAgain } from "../../pool-reviewers/pool-reviewers/head-standing.ts";
import { readEach } from "../../pool-settle/pool-reads.ts";
import { reviewAtHead } from "../../pr-state-machine/settle-and-review.ts";
import { readFeedbackOf } from "../../pull-reading/read-feedback.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { Finding } from "../../queue/rounds/queue-finding-rounds.types.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { replyAuthorsOf, standingBlock } from "../../reviewer-port/reviewer-port.ts";
import { stoppedRoundStop } from "../../round-limits/feedback-round-end.ts";
import type { BlockedPull } from "../../round-limits/feedback-round-end.types.ts";
import { isBoardsOwnComment } from "../../round-limits/standoff-words.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { log, messageOf } from "../pool-state.ts";
import { blockTextOf } from "./pool-deciding.ts";
import type { ReplyWindow, Round } from "./pool-feedback-round-end.types.ts";

/**
 * Why the round of `entry`, which ended `reviewed`, is a person's: a pull request of it the reviewer blocked before the round started still stands blocked, with no reply to the block. Null when there is none: a reply,
 * one that disputes a decision included, goes to the reviewer, which looks at the head again with it (HEY-277). What cannot be read is said on the log and judged answered: the worker is not to blame for it, and the stale-block flag still finds the block (A11-213). `context` is the pool.
 */
export async function stoppedRound(context: PoolContext, entry: Entry): Promise<string | null> {
  const round = await roundOf(context, entry);
  if (round === null) {
    log(`${entry.ticket.key}: its round's start or the account the board acts as is not known, so whether it answered its reviews is not checked`);
    return null;
  }
  const read = await readEach(entry.review ?? [], ({ url }) => readBlocked(context, url, round));
  return stoppedRoundStop(read.filter((pull): pull is BlockedPull => pull !== null), round.startedAt);
}

/** The round that just ended on a run, from its `ticket`, when it `startedAt` and its `standoff`, or null when its start or the worker's account is not known. `context` is the pool. */
async function roundOf(context: PoolContext, { ticket, startedAt, standoff }: Entry): Promise<Round | null> {
  const self = await attemptAsync(async () => context.ownLogin.value ?? await context.ownLogin.readOnce(context.codeHost));
  return startedAt === undefined || !self.ok || self.value === null ? null : { key: ticket.key, startedAt, self: self.value, standoff };
}

/** {@link blockedPull}, with a read that failed said on the log and answered as no block. `context` is the pool, `url` the pull request and `round` the round that ended. */
async function readBlocked(context: PoolContext, url: string, round: Round): Promise<BlockedPull | null> {
  const read = await attemptAsync(() => blockedPull(context, url, round));
  if (read.ok) return read.value;
  log(lostLine(`${round.key}: whether its round answered the review of ${url} could not be checked (${messageOf(read.error).split("\n", 1)[0]}), so it ends reviewed`));
  return null;
}

/**
 * The pull request `url` as the reviewer blocks it at its head, or null when it is not open or not blocked there. THROWS when the host cannot say. What the worker just pushed or posted is read, not what a sweep read before (A11-365). `context` is the pool
 * and `round` the round that ended.
 */
async function blockedPull(context: PoolContext, url: string, round: Round): Promise<BlockedPull | null> {
  context.codeHost.refreshPull?.(url);
  const read = await readFeedbackOf(context, url, round.self);
  if (read === null) throw new Error("its feedback could not be read");
  if (read.state !== "open" || reviewAtHead(read) !== "changes-requested") return null;
  const state = await context.codeHost.readReviewState(url);
  if (state === null) throw new Error("its reviews could not be read");
  const block = standingBlock(state.reviews, state.head);
  if (block === null) return null;
  return { url, head: state.head, blockedAt: block.at, review: blockTextOf(state), replies: await repliesSince(context, url, { since: block.at, self: round.self }), isReviewerLookingAgain: isReviewerLookingAgain(context, url, state),
    standingOff: isStandoffOf(round.standoff, url, state.head) && round.standoff.stage !== "done" };
}

/** How many replies answer a block on the pull request `url` posted at `since`, by the worker's account `self`, the workers' App or a person the org declares. THROWS when they cannot be read: that is never "no reply". `context` is the pool. */
async function repliesSince(context: PoolContext, url: string, { since, self }: ReplyWindow): Promise<number> {
  const replies = await context.codeHost.readReplies(url, { since, authors: replyAuthorsOf(self) });
  if (replies === null) throw new Error("its replies could not be read");
  return replies.filter(({ text }) => !isBoardsOwnComment(text)).length;
}

/** The findings a round about to start on the blocks of the pull requests `urls` answers. `context` is the pool. */
export async function standingFindings(context: PoolContext, urls: readonly string[]): Promise<readonly Finding[]> {
  const read = await readEach(urls, (url) => findingOn(context, url));
  return read.filter((finding): finding is Finding => finding !== null);
}

/** The finding on the pull request `url`, or null. One that cannot be read has none counted, and is said on the log: the cap on all the board's rounds still holds it. `context` is the pool. */
async function findingOn(context: PoolContext, url: string): Promise<Finding | null> {
  const state = await attemptAsync(() => context.codeHost.readReviewState(url));
  if (state.ok && state.value !== null) return findingOf(url, state.value);
  log(`${url}: its review could not be read, so this round is not counted against its finding`);
  return null;
}

/** The reviewer's block at the head of `state`, the pull request `url`, with its text, or null when none stands there or the host gave no text. PURE. */
function findingOf(url: string, state: ReviewState): Finding | null {
  const body = standingBlock(state.reviews, state.head) === null ? null : blockTextOf(state);
  return body === null ? null : { url, body };
}
