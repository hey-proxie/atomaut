// @ts-check
/** The reviewer's word on the pull requests of a watched run. */

import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { recordVerdictNotPosted } from "../queue/queue-transitions.ts";
import { acceptanceAsk } from "../review-blocks/ask-worker.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { reviewerLogin,reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import type { ReviewerWord, SaidAndRetry, UnpostedLine, WordLook } from "./pool-reviewers.types.ts";
import { noteReviewerLook, reviewPull } from "./pool-reviewers/pull-look.ts";
import { isReviewBlocked } from "./reviewer-start-attempts/head-holds.ts";
export { isBodyChangedSinceReview, namedCommitOf } from "./rereview-starts/answers-since.ts";
export { oneLookAtATime } from "./rereview-starts/look-guard.ts";
export { sayOnce } from "./rereview-starts/say-once.ts";
export { recordReview, reviewsRecorded } from "./reviewer-look.ts";
export { startFor } from "./reviewer-look/first-start.ts";
export { showStartRefusals } from "./reviewer-look/refusal-card.ts";
export { briefOf } from "./reviewer-start-attempts.ts";
export type { ReviewedHead } from "./reviewer-start-attempts.types.ts";
export { reviewLabel } from "./reviewer-start-attempts/fit-wait.ts";
export { isReviewBlocked, isStillBlockedAt } from "./reviewer-start-attempts/head-holds.ts";
export { adoptRememberedReviewers, rememberReviewers } from "./reviewer-start-attempts/memory-file.ts";
export { REVIEW_START_LIMIT_MS } from "./reviewer-start-attempts/recorded-start.ts";
export { rereviewAgain, rereviewOnAsk } from "./unposted-verdicts/asked-rereview.ts";
export { isRefusedOverEarlier } from "./unposted-verdicts/kept-ask.ts";
export { MAX_REPOST_ATTEMPTS, VERDICT_RETRY_MS } from "./unposted-verdicts/verdict-lines.ts";

/**
 * The reviewer for each open pull request of a watched run, when the machine starts one (`reviewPull`): a `not-convinced` verdict on a head asks the worker to
 * answer it until a round for it is queued (`reviewerResumed`, marked by `recordAsks`). Returns the reviewer's word: the lines a round's brief says it answers, none for `convinced` or a head with no verdict yet, and the heads those lines ask about.
 * A reviewer that ended without its verdict on the pull request is looked at first (`unpostedVerdict`), so a reviewer started in this watch is not judged
 * before it has begun. The run records what is still not posted (`verdictNotPosted`), and that is cleared once every pull request has its verdict.
 * @param context the pool
 * @param entry the run that holds the watched pull requests
 * @param urls the watched pull requests' addresses
 */
export async function reviewerWordOn(context: PoolContext, entry: Entry, urls: readonly string[]): Promise<ReviewerWord> {
  const { reviewer } = context;
  const word = noWord();
  if (reviewer === undefined) return word;
  const unposted: UnpostedLine[] = [];
  for (const url of urls) {
    addWord(word, await reviewerWordOf({ ctx: context, reviewer, url, unposted }));
  }
  recordVerdictsNotPosted(context, entry, unposted);
  return word;
}

async function reviewerWordOf({ ctx: context, reviewer, url, unposted }: Readonly<WordLook>): Promise<ReviewerWord> {
  const pulled = await reviewPull({ ctx: context, reviewer, url });
  noteReviewerLook(context, url, { isChecked: pulled !== null, nextLook: "watch" });
  if (pulled === null) return noWord();
  const { state, unposted: said } = pulled;
  const key = `${url}@${state.head}`;
  if (said !== null) unposted.push({ said, retryAt: context.reviewerReposts.get(key)?.retryAt, blocked: isReviewBlocked(context, url, state.head) });
  return verdictWord(context, url, state);
}

function recordVerdictsNotPosted(context: PoolContext, entry: Entry, unposted: readonly UnpostedLine[]): void {
  const { said, retryAt } = notPostedOf(unposted);
  if (said === entry.verdictNotPosted && retryAt === entry.verdictRetryAt) {
    return;
  }

  if (said !== undefined && said !== entry.verdictNotPosted) log(`${entry.ticket.key}: ${said}`);
  update(context, (queue) => recordVerdictNotPosted(queue, entry.ticket.key, { reason: said, retryAt }));
}

/**
 * What {@link reviewerWordOn} would answer for the pull requests at `urls`, with no look at their reviewers (HEY-287): the attempts to post a verdict are counted by look, so the looks stay the timed watch's.
 * @param context the pool
 * @param urls the pull requests' addresses
 */
export async function hintedReviewerWord(context: PoolContext, urls: readonly string[]): Promise<ReviewerWord> {
  const word = noWord();
  if (context.reviewer === undefined) return word;
  for (const url of urls) {
    const state = await context.codeHost.readReviewState(url);
    if (state !== null) addWord(word, verdictWord(context, url, state));
  }
  return word;
}

const noWord = (): ReviewerWord => ({ lines: [], requested: [], mends: [] });

/** Adds the word `more` to `word`. */
function addWord(word: ReviewerWord, more: ReviewerWord): void {
  word.lines.push(...more.lines);
  word.requested.push(...more.requested);
  word.mends.push(...more.mends);
}

/**
 * What a round answers of the reviewer's word on the head of `state`: a change it asks of the description, and requested changes, neither once it was asked. Marks nothing.
 * @param context the pool
 * @param url the pull request's address
 * @param state what the code host says of it
 */
function verdictWord(context: PoolContext, url: string, state: ReviewState): ReviewerWord {
  const { head } = state;
  const { lines, mends } = acceptanceAsk(context, url, head);
  if (reviewVerdict(state.reviews, head) !== "not-convinced" || context.reviewerResumed.has(`${url}@${head}`)) return { lines, mends, requested: [] };
  return { lines: [...lines, `${reviewerLogin()} requested changes on ${url} at ${head}: fix what its review found, then push.`], mends, requested: [{ url, head }] };
}

/**
 * What a run says of all its `unposted` verdicts, and the retry it shows. The retry is the run's only when every head it says has one (A11-485): a head with none is waiting on nothing the pool does. A blocked review (HEY-275) has none and is said last, so the line opens as a blocked one only when no other verdict is owed. PURE.
 */
function notPostedOf(unposted: readonly UnpostedLine[]): Readonly<SaidAndRetry> {
  const owed = unposted.filter(({ blocked }) => !blocked);
  const lines = [...owed, ...unposted.filter(({ blocked }) => blocked)].map(({ said }) => said);
  const retries = owed.flatMap(({ retryAt }) => (retryAt === undefined ? [] : [retryAt]));
  return { said: lines.length > 0 ? lines.join("; ") : undefined, retryAt: retries.length > 0 && retries.length === owed.length ? Math.min(...retries) : undefined };
}
