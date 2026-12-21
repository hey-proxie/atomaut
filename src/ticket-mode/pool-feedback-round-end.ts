// @ts-check
/** module: the reads of a feedback round's pull requests -- whether the round answered the reviewer's block as it ended, and the findings a round about to start answers (HEY-83) */
import { attemptAsync } from "../lib/attempt.ts";
import { isStandoffOf } from "./board-view/stale-block.ts";
import { type BlockedPull, type Dispute, type RoundStop, stoppedRoundStop } from "./feedback-round-end.ts";
import { type PoolContext } from "./pool-context.ts";
import { blockTextOf } from "./pool-deciding.ts";
import { readEach } from "./pool-reads.ts";
import { reviewerLooksAgain } from "./pool-reviewers.ts";
import { log, messageOf } from "./pool-state.ts";
import { reviewAtHead } from "./pr-state-machine.ts";
import type { Entry } from "./queue/queue-entries-and-outcomes.ts";
import type { Finding } from "./queue/queue-finding-rounds.ts";
import { readFeedbackOf } from "./read-feedback.ts";
import { replyAuthorsOf, type ReviewState, standingBlock } from "./reviewer-port.ts";
import { disputeLine } from "./standoff-dispute.ts";
import { isRereviewComment } from "./standoff-words.ts";

/** A round that ended: its ticket, when it started, the account its worker writes as, the stand-off its run holds, and whether it started because the ticket's Decisions changed (`decided`). */
type Round = Readonly<{ key: string; startedAt: number; self: string; standoff: Entry["standoff"]; decided: boolean }>;

/**
 * Why the round of `entry`, which ended `reviewed`, is a person's: a pull request of it the reviewer blocked before the round started still stands blocked, with no reply to the block, or with a reply that disputes a decision (HEY-245, which a
 * person owes, under `contradicts`). Null when there is none. What cannot be read is said on the log
 * and judged answered: the worker is not to blame for it, and the stale-block flag still finds the block (A11-213). `ctx` is the pool.
 */
export async function stoppedRound(ctx: PoolContext, entry: Entry): Promise<RoundStop | null> {
  const round = await roundOf(ctx, entry);
  if (round === null) {
    log(`${entry.ticket.key}: its round's start or the account the board acts as is not known, so whether it answered its reviews is not checked`);
    return null;
  }
  const read = await readEach(entry.review ?? [], ({ url }) => readBlocked(ctx, url, round));
  return stoppedRoundStop(read.filter((pull): pull is BlockedPull => pull !== null), round.startedAt);
}

/** The round that just ended on a run, from its `ticket`, when it `startedAt`, its `standoff` and whether it started on changed `decisions`, or null when its start or the worker's account is not known. `ctx` is the pool. */
async function roundOf(ctx: PoolContext, { ticket, startedAt, standoff, decisions }: Entry): Promise<Round | null> {
  const self = await attemptAsync(async () => ctx.ownLogin.value ?? await ctx.ownLogin.readOnce(ctx.codeHost));
  return startedAt === undefined || !self.ok || self.value === null ? null : { key: ticket.key, startedAt, self: self.value, standoff, decided: decisions === true };
}

/** {@link blockedPull}, with a read that failed said on the log and answered as no block. `ctx` is the pool, `url` the pull request and `round` the round that ended. */
async function readBlocked(ctx: PoolContext, url: string, round: Round): Promise<BlockedPull | null> {
  const read = await attemptAsync(() => blockedPull(ctx, url, round));
  if (read.ok) return read.value;
  log(`${round.key}: whether its round answered the review of ${url} could not be checked (${messageOf(read.error).split("\n")[0]}), so it ends reviewed`);
  return null;
}

/**
 * The pull request `url` as the reviewer blocks it at its head, or null when it is not open or not blocked there. THROWS when the host cannot say. What the worker just pushed or posted is read, not what a sweep read before (A11-365). `ctx` is the pool
 * and `round` the round that ended.
 */
async function blockedPull(ctx: PoolContext, url: string, round: Round): Promise<BlockedPull | null> {
  ctx.codeHost.refreshPull?.(url);
  const read = await readFeedbackOf(ctx, url, round.self);
  if (read === null) throw new Error("its feedback could not be read");
  if (read.state !== "open" || reviewAtHead(read) !== "changes-requested") return null;
  const state = await ctx.codeHost.readReviewState(url);
  if (state === null) throw new Error("its reviews could not be read");
  const block = standingBlock(state.reviews, state.head);
  if (block === null) return null;
  return { url, head: state.head, blockedAt: block.at, review: blockTextOf(state), ...await repliesSince(ctx, url, { since: block.at, self: round.self, disputeSince: round.decided ? round.startedAt : 0 }), reviewerLooksAgain: reviewerLooksAgain(ctx, url, state),
    standingOff: isStandoffOf(round.standoff, url, state.head) && round.standoff.stage !== "done" };
}

/**
 * The replies that answer a block on the pull request `url` posted at `since`, by the worker's account `self`, the workers' App or a person the org declares: how many, and the newest one's dispute of a decision, absent when it disputes none. A worker
 * that disputes and then answers has withdrawn the dispute, and a person's answer in the Decisions withdraws a dispute posted before `disputeSince`, the start of the round that answers it. THROWS when they cannot be read: that is never "no reply". `ctx` is the pool.
 */
async function repliesSince(ctx: PoolContext, url: string, { since, self, disputeSince }: Readonly<{ since: number; self: string; disputeSince: number }>): Promise<Readonly<{ replies: number; dispute?: Dispute }>> {
  const replies = await ctx.codeHost.readReplies(url, { since, authors: replyAuthorsOf(self) });
  if (replies === null) throw new Error("its replies could not be read");
  const answers = replies.filter(({ text }) => !isRereviewComment(text)).sort((a, b) => a.at - b.at);
  const newest = answers.at(-1);
  const line = newest === undefined || newest.at < disputeSince ? null : disputeLine(newest.text);
  return { replies: answers.length, ...(newest === undefined || line === null ? {} : { dispute: { line, url: newest.url } }) };
}

/** The findings a round about to start on the blocks of the pull requests `urls` answers. `ctx` is the pool. */
export async function standingFindings(ctx: PoolContext, urls: readonly string[]): Promise<readonly Finding[]> {
  const read = await readEach(urls, (url) => findingOn(ctx, url));
  return read.filter((finding): finding is Finding => finding !== null);
}

/** The finding on the pull request `url`, or null. One that cannot be read has none counted, and is said on the log: the cap on all the board's rounds still holds it. `ctx` is the pool. */
async function findingOn(ctx: PoolContext, url: string): Promise<Finding | null> {
  const state = await attemptAsync(() => ctx.codeHost.readReviewState(url));
  if (state.ok && state.value !== null) return findingOf(url, state.value);
  log(`${url}: its review could not be read, so this round is not counted against its finding`);
  return null;
}

/** The reviewer's block at the head of `state`, the pull request `url`, with its text, or null when none stands there or the host gave no text. PURE. */
function findingOf(url: string, state: ReviewState): Finding | null {
  const body = standingBlock(state.reviews, state.head) === null ? null : blockTextOf(state);
  return body === null ? null : { url, body };
}
