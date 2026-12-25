// @ts-check

import { reviewerLogin, reviewedRepositoriesOf, type ReviewerPort, type ReviewerRef, type ReviewState, reviewPostedAt, reviewVerdict, splitHeadKey, warmOrigins } from "../reviewer-port/reviewer-port.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { goingOnWhileClaimsWait, type TakeLook } from "../outside-calls/claim-retry.ts";
import { isGreenHeadDue } from "./green-head-due.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { recordVerdictNotPosted } from "../queue/queue-transitions.ts";
import type { ApprovedPull } from "../queue/run-log.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { AWAITING_PERSON_LINE, claimWarning, NOT_READ_LINE, pullReviewText, REVIEWER_OFF_LINE } from "../board-view/pull-review-state.ts";
import { boardPullsOf } from "../pull-reading/kept-pulls.ts";
import { repositorySlugOf, samePull } from "../board-view/pull-url.ts";
import { hasDecisionsSection } from "../decisions/ticket-decisions.ts";
import { refreshTicketText } from "./pool-held-text.ts";
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import { endReviewHolds, reconcileHolds, retryReviewHolds, settleClosedReviewHold, withBoardHolds } from "../merge-holds/review.ts";
import { reviewHeldPulls } from "../merge-holds/review-told.ts";
import { acceptanceRoundLine } from "../review-blocks/block.ts";
import { isReviewBlocked, rememberReviewers, type ReviewedHead, decisionsChangeSince, adoptRememberedReviewers, reviewLabel, rereviewKey } from "./reviewer-start-attempts.ts";
import { oneLookAtATime, decisionsLookOf, bodyChangeSince, leaveIfTaken } from "./rereview-starts.ts";
import { wroteVerdictSinceStart, keepBlock } from "./unposted-verdicts.ts";
import { lookAt, CLAIM_PROBLEM, showStartRefusals } from "./reviewer-look.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
export { rememberReviewers, REVIEW_START_LIMIT_MS, briefOf, isReviewBlocked, stillBlockedAt, reviewLabel, adoptRememberedReviewers } from "./reviewer-start-attempts.ts";
export type { ReviewedHead } from "./reviewer-start-attempts.ts";
export { namedCommitOf, sayOnce, oneLookAtATime, bodyChangedSinceReview } from "./rereview-starts.ts";
export { MAX_REPOST_ATTEMPTS, VERDICT_RETRY_MS, isRefusedOverEarlier, rereviewOnAsk, rereviewAgain } from "./unposted-verdicts.ts";
export { showStartRefusals, startFor, recordReview, reviewsRecorded } from "./reviewer-look.ts";

/**
 * The reviewer for each open pull request of a watched run, when the machine starts one (`reviewPull`): the first `not-convinced` verdict on each head asks
 * the worker to answer it (`reviewerResumed`). Returns the reviewer's word: the lines a round's brief says it answers, none for `convinced` or a head with no verdict yet, and the heads those lines ask a fix for.
 * A reviewer that ended without its verdict on the pull request is looked at first (`unpostedVerdict`), so a reviewer started in this watch is not judged
 * before it has begun. The run records what is still not posted (`verdictNotPosted`), and that is cleared once every pull request has its verdict.
 * @param ctx the pool
 * @param entry the run that holds the watched pull requests
 * @param urls the watched pull requests' addresses
 */
export async function reviewerWordOn(ctx: PoolContext, entry: Entry, urls: readonly string[]): Promise<ReviewerWord> {
  const { reviewer } = ctx;
  const word = noWord();
  if (reviewer === undefined) return word;
  const unposted: UnpostedLine[] = [];
  for (const url of urls) {
    addWord(word, await reviewerWordOf({ ctx, reviewer, url, unposted }));
  }
  recordVerdictsNotPosted(ctx, entry, unposted);
  return word;
}

async function reviewerWordOf({ ctx, reviewer, url, unposted }: Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; unposted: UnpostedLine[] }>): Promise<ReviewerWord> {
  const pulled = await reviewPull({ ctx, reviewer, url });
  if (pulled === null) {
    log(`${url}: its reviewer could not be checked, the next watch asks again`);
    return noWord();
  }
  const { state, unposted: said } = pulled;
  const key = `${url}@${state.head}`;
  if (said !== null) unposted.push({ said, retryAt: ctx.reviewerReposts.get(key)?.retryAt, blocked: isReviewBlocked(ctx, url, state.head) });
  return verdictWord(ctx, url, state);
}

function recordVerdictsNotPosted(ctx: PoolContext, entry: Entry, unposted: readonly UnpostedLine[]): void {
  const { said, retryAt } = notPostedOf(unposted);
  if (said !== entry.verdictNotPosted || retryAt !== entry.verdictRetryAt) {
    if (said !== undefined && said !== entry.verdictNotPosted) log(`${entry.ticket.key}: ${said}`);
    update(ctx, (queue) => recordVerdictNotPosted(queue, entry.ticket.key, { reason: said, retryAt }));
  }
}

/**
 * What {@link reviewerWordOn} would answer for the pull requests at `urls`, with no look at their reviewers (HEY-287): the attempts to post a verdict are counted by look, so the looks stay the timed watch's.
 * @param ctx the pool
 * @param urls the pull requests' addresses
 */
export async function hintedReviewerWord(ctx: PoolContext, urls: readonly string[]): Promise<ReviewerWord> {
  const word = noWord();
  if (ctx.reviewer === undefined) return word;
  for (const url of urls) {
    const state = await ctx.codeHost.readReviewState(url);
    if (state !== null) addWord(word, verdictWord(ctx, url, state));
  }
  return word;
}

/** What a round answers of the reviewer's word: its `lines`, and the heads with requested changes that one of them each asks to have fixed (`requested`). */
export type ReviewerWord = { lines: string[]; requested: ApprovedPull[] };

const noWord = (): ReviewerWord => ({ lines: [], requested: [] });

/** Adds the word `more` to `word`. */
function addWord(word: ReviewerWord, more: ReviewerWord): void {
  word.lines.push(...more.lines);
  word.requested.push(...more.requested);
}

/**
 * What a round answers of the reviewer's word on the head of `state`: a change it asks of the description, and requested changes, each once.
 * @param ctx the pool
 * @param url the pull request's address
 * @param state what the code host says of it
 */
function verdictWord(ctx: PoolContext, url: string, state: ReviewState): ReviewerWord {
  const key = `${url}@${state.head}`;
  const mend = askToMendAcceptance(ctx, url, key);
  if (reviewVerdict(state.reviews, state.head) !== "not-convinced" || ctx.reviewerResumed.has(key)) return { lines: mend, requested: [] };
  ctx.reviewerResumed.add(key);
  rememberReviewers(ctx);
  return { lines: [...mend, `${reviewerLogin()} requested changes on ${url} at ${state.head}: fix what its review found, then push.`], requested: [{ url, head: state.head }] };
}

/** What a run says of one pull request whose verdict is not posted, when the pool tries again, and whether its review is `blocked` (HEY-275). */
type UnpostedLine = Readonly<{ said: string; retryAt?: number; blocked: boolean }>;

/**
 * What a run says of all its `unposted` verdicts, and the retry it shows. The retry is the run's only when every head it says has one (A11-485): a head with none is waiting on nothing the pool does. A blocked review (HEY-275) has none and is said last, so the line opens as a blocked one only when no other verdict is owed. PURE.
 */
function notPostedOf(unposted: readonly UnpostedLine[]): Readonly<{ said: string | undefined; retryAt: number | undefined }> {
  const owed = unposted.filter(({ blocked }) => !blocked);
  const lines = [...owed, ...unposted.filter(({ blocked }) => blocked)].map(({ said }) => said);
  const retries = owed.flatMap(({ retryAt }) => (retryAt === undefined ? [] : [retryAt]));
  return { said: lines.length > 0 ? lines.join("; ") : undefined, retryAt: retries.length > 0 && retries.length === owed.length ? Math.min(...retries) : undefined };
}

/** What a round asks of the worker of the pull request at `url` whose acceptance stops the review of its head `key` (HEY-275): one line, once for the head, recorded in the pool `ctx` before it is asked; none for a block that is not the acceptance's. */
function askToMendAcceptance(ctx: PoolContext, url: string, key: string): string[] {
  const repost = ctx.reviewerReposts.get(key);
  if (repost?.blocked?.fault !== "acceptance" || repost.blocked.asked !== undefined) return [];
  ctx.reviewerReposts.set(key, { ...repost, blocked: { ...repost.blocked, asked: ctx.now() } });
  rememberReviewers(ctx);
  return [acceptanceRoundLine(url, repost.blocked)];
}

/**
 * One open pull request at its current head, as the pool looks at it (A11-119): a posted verdict is remembered, a reviewer that ended without one is looked
 * at (`unpostedVerdict`), a head whose checks have settled green gets its reviewer once (`startFor`), and a posted verdict closes its reviewer. What it
 * read is kept for the board (`pullReads`). Returns the state read and the verdict not posted, or null when GitHub did not say, which the caller says.
 * A wait to fit the host is dropped as the look begins, and whatever still wants a reviewer asks again in it (HEY-143). A head is started once (`reviewerStarted`, recorded before the start), and never when a review is already posted on it.
 * @param look the pool, the reviewer port it starts the reviewer with, the pull request's address, and the state the last look read
 * @param look.ctx the pool
 * @param look.reviewer the reviewer port it starts the reviewer with
 * @param look.url the pull request's address
 * @param look.given the state the last look read (`state`), and whether its start may be early (`early`)
 */
function reviewPull(look: Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; given?: Readonly<{ state?: ReviewState; early?: boolean }> }>): Promise<Readonly<{ state: ReviewState; unposted: string | null }> | null> {
  const { ctx, reviewer, url, given = {} } = look;
  return oneLookAtATime(ctx, url, (waited) => lookAt({ ctx, reviewer, url, given: waited ? { ...given, state: undefined } : given }));
}

/**
 * Keeps the word of the reviewer of the head of `on` that it can give no verdict (HEY-275) when no sweep has seen it yet, and answers whether the head is blocked. For the pass after a restart, which would take that reviewer for a lost one: one still at work may yet
 * give a verdict, and a verdict file written since the reviewer started wins, and is the pass's to post.
 */
export async function keepUnseenBlock(on: ReviewedHead): Promise<boolean> {
  const { ctx, reviewer, url, state } = on;
  if (isReviewBlocked(ctx, url, state.head)) return true;
  if (wroteVerdictSinceStart(on) || await reviewer.settled({ pr: url, head: state.head }) === "working") return false;
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  return keepBlock(on, look !== undefined && reviewPostedAt(state.reviews, state.head) ? { since: look.at } : {});
}

/**
 * Whether the ticket's Decisions changed since the reviewer of the head of `state`, the pull request at `url` in the pool `ctx`, was last briefed (HEY-207), the ticket read from the tracker first: `unknown` when no look says which it was given and the ticket states some, so
 * the change cannot be told.
 */
export async function decisionsSinceReview(ctx: PoolContext, url: string, state: ReviewState): Promise<"changed" | "unchanged" | "unknown"> {
  const holder = heldBy(ctx, url);
  if (holder === undefined) return "unchanged";
  await refreshTicketText(ctx, holder.ticket.key);
  const held = heldBy(ctx, url);
  const look = decisionsLookOf(ctx, url, state);
  if (look?.decisions === undefined) return hasDecisionsSection(held?.ticket.description) ? "unknown" : "unchanged";
  return decisionsChangeSince(look, held).length > 0 ? "changed" : "unchanged";
}

/**
 * Whether the reviewer has something new to look at for the block at the head of `state`, or is looking (A11-235, A11-250): the description or the ticket's Decisions read differently from its last look, or a re-review is under way. `ctx` is the pool and
 * `url` the pull request.
 */
export function reviewerLooksAgain(ctx: PoolContext, url: string, state: ReviewState): boolean {
  const look = ctx.reviewerMemory.looks.get(`${url}@${state.head}`);
  const read = ctx.pullReads.get(url);
  return (read?.rereview === true && read.head === state.head) || bodyChangeSince(look, state).length > 0 || decisionsChangeSince(decisionsLookOf(ctx, url, state), heldBy(ctx, url)).length > 0;
}

/**
 * Every open pull request of the repositories the org holds gets its reviewer on each new head, whatever run it has (A11-119): a head whose checks have
 * settled green is started once, a head with a posted verdict is not, and a new head after requested changes is. It runs on the server's sweep, not on
 * `watchFeedback`, which reads only the pull requests of a watched run: one still running, one that ended `needs-human`, and one a person opened with no run
 * are all reviewed here. It queues no worker round, since a round is for a watched run. Runs only where there is a reviewer; what `ticket:review` started
 * is adopted first, so the two never start a second reviewer for one head. What a pull request showed is forgotten once it is no longer listed, unless a repository could not be listed: then it stays until the next sweep reads it.
 * @param ctx the pool
 */
export async function reviewNewHeads(ctx: PoolContext): Promise<void> {
  if (ctx.reviewer === undefined) return listWhileOff(ctx);
  adoptRememberedReviewers(ctx);
  const listed = new Set<string>();
  if (!await reviewEachRepository(ctx, listed) && !isBoardStopping()) forgetUnlistedReads(ctx, listed);
  forgetMendedClaimProblems(ctx);
}

async function reviewEachRepository(ctx: PoolContext, listed: Set<string>): Promise<boolean> {
  const { settings } = ctx;
  let unlisted = false;
  await goingOnWhileClaimsWait(ctx, async (take) => {
    for (const repository of untilStop(reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, ctx.deps.originRun)))) {
      if (await reviewRepository({ ctx, repository, listed, take })) unlisted = true;
    }
  });
  return unlisted;
}

async function reviewRepository({ ctx, repository, listed, take }: Readonly<{ ctx: PoolContext; repository: string; listed: Set<string>; take: TakeLook }>): Promise<boolean> {
  const urls = await ctx.codeHost.openPullUrlsOf(repository);
  if (urls === null) {
    log(`${repository}: its open pull requests could not be listed, so their reviewers are looked at on the next sweep`);
    return true;
  }
  await reviewOpenUrls({ ctx, listed, urls, take });
  return false;
}

async function reviewOpenUrls({ ctx, listed, urls, take }: { ctx: PoolContext; listed: Set<string>; urls: readonly string[]; take: TakeLook }): Promise<void> {
  const { reviewer } = ctx;
  if (reviewer === undefined) return;
  for (const url of untilStop(urls)) {
    listed.add(url);
    await take(url, () => reviewOpenUrl(ctx, reviewer, url));
  }
}

/**
 * One open pull request, looked at by a sweep: its unposted verdict is said when it changes, since a verdict that stays unposted is one line, not one per sweep.
 * @param ctx the pool
 * @param reviewer the reviewer port
 * @param url the pull request's address
 */
async function reviewOpenUrl(ctx: PoolContext, reviewer: ReviewerPort, url: string): Promise<void> {
  const before = ctx.pullReads.get(url)?.unposted ?? null;
  leaveIfTaken(ctx, url, url);
  const pulled = await reviewPull({ ctx, reviewer, url });
  if (pulled === null) { log(`${url}: its reviewer could not be checked, the next sweep asks again`); return; }
  if (pulled.unposted !== null && pulled.unposted !== before) log(`${url}: ${pulled.unposted}`);
}

/** Forgets what the pool `ctx` showed for pull requests no longer on the list `listed`: their reads, review waits, closed refusals and green sightings. */
function forgetUnlistedReads(ctx: PoolContext, listed: Set<string>): void {
  const { pullReads } = ctx;
  for (const url of [...pullReads.keys()]) if (!listed.has(url)) pullReads.delete(url);
  forgetReviewWaits(ctx, listed);
  forgetClosedRefusals(ctx, listed);
  for (const key of [...ctx.greenSeen.keys()]) if (!listed.has(splitHeadKey(key).url)) ctx.greenSeen.delete(key);
}

/** Forgets in `fit` the waits of the reviewers of pull requests that are no longer `open` (HEY-143), which are looked at no more. */
function forgetReviewWaits({ fit }: PoolContext, open: ReadonlySet<string>): void {
  const wanted = new Set([...open].map(reviewLabel));
  for (const label of [...fit.waits.keys()]) if (label.startsWith(reviewLabel("")) && !wanted.has(label)) fit.waits.delete(label);
}

/**
 * Forgets the claim problems no pull request has any more, so one that comes back is said again (A11-172).
 * @param ctx the pool
 */
function forgetMendedClaimProblems(ctx: PoolContext): void {
  const standing = new Set([...ctx.pullReads.values()].flatMap(({ unclaimed }) => (unclaimed === undefined ? [] : [`${CLAIM_PROBLEM}${unclaimed.reason}`])));
  for (const key of [...ctx.refusedHeads]) if (key.startsWith(CLAIM_PROBLEM) && !standing.has(key)) ctx.refusedHeads.delete(key);
}

/**
 * THE FIRST REVIEW OF A GREEN HEAD STARTS WITHIN 2 MINUTES OF ITS CHECKS GOING GREEN (A11-306). `reviewNewHeads` looks at everything about a pull request's reviewer, and its counts (the refusals that ask a person, A11-241, and the re-posts of a verdict, A11-83) are
 * counted per look, so it stays on the feedback cadence; this pass is on a minute and does one thing: it reads each open pull request's state, and looks at the ones whose head is green, has no review and has no reviewer started and no start refused, with the same
 * `reviewPull` and so the same start. A start it makes counts no refusal (`early`), and a head it left is looked at by `reviewNewHeads` as before, so the idle gap of a green head waiting for a sweep is at most this pass's cadence and nothing else changes.
 * A head owed a re-review that found no room is looked at too (HEY-143). Each pull request read is then held from the merge queue, or let back, as its review says (HEY-371).
 * @param ctx the pool
 */
export async function startGreenReviewers(ctx: PoolContext): Promise<void> {
  const { codeHost, reviewer, settings } = ctx;
  if (reviewer === undefined) return endReviewHolds(ctx);
  adoptRememberedReviewers(ctx);
  await goingOnWhileClaimsWait(ctx, async (take) => {
    for (const repository of untilStop(reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, ctx.deps.originRun)))) {
      for (const url of untilStop((await codeHost.openPullUrlsOf(repository)) ?? [])) await take(url, () => reviewGreenHead(ctx, url));
    }
  });
  if (!isBoardStopping()) await retryReviewHolds(ctx);
}

async function reviewGreenHead(ctx: PoolContext, url: string): Promise<void> {
  const { codeHost, reviewer } = ctx;
  if (reviewer === undefined) return;
  const state = await codeHost.readReviewState(url);
  if (state === null) return;
  if (await isGreenHeadDue(ctx, url, state)) {
    leaveIfTaken(ctx, url, url);
    await reviewPull({ ctx, reviewer, url, given: { state, early: true } });
  }
  await reconcileHolds(ctx, url, state);
}

/**
 * {@link startGreenReviewers} for the pull requests at `urls` alone, because a delivery named them (HEY-287): the same open lists, asked of their repositories only, and the same look. One that is not open in a reviewed repository is left.
 * @param ctx the pool
 * @param urls the pull requests the delivery named
 */
export async function startGreenReviewersOf(ctx: PoolContext, urls: readonly string[]): Promise<void> {
  const { reviewer, settings } = ctx;
  if (reviewer === undefined) return;
  adoptRememberedReviewers(ctx);
  await goingOnWhileClaimsWait(ctx, async (take) => {
    for (const repository of untilStop(reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, ctx.deps.originRun)))) await reviewNamedIn(ctx, repository, { urls, take });
  });
}

/**
 * Looks at the green heads of the pull requests of `repository` that are open and among `urls`.
 * @param ctx the pool
 * @param repository `owner/name`
 * @param delivery what this look is made for
 * @param delivery.urls the pull requests the delivery named
 * @param delivery.take the sweep's way of taking a look
 */
async function reviewNamedIn(ctx: PoolContext, repository: string, { urls, take }: Readonly<{ urls: readonly string[]; take: TakeLook }>): Promise<void> {
  const named = urls.filter((url) => repositorySlugOf(url)?.toLowerCase() === repository.toLowerCase());
  if (named.length === 0) return;
  const open = (await ctx.codeHost.openPullUrlsOf(repository)) ?? [];
  for (const url of untilStop(open.filter((listed) => named.some((asked) => samePull(asked, listed))))) await take(url, () => reviewGreenHead(ctx, url));
}

/**
 * Forgets the refusals of pull requests that are no longer open (A11-241), so a merged or closed pull request does not keep a run at Needs you, or `atomaut doctor` failing.
 * @param ctx the pool
 * @param open the `url`s of the pull requests still open
 */
function forgetClosedRefusals(ctx: PoolContext, open: ReadonlySet<string>): void {
  const { refusals } = ctx.reviewerMemory;
  const gone = [...refusals.keys()].filter((key) => !open.has(splitHeadKey(key).url));
  if (gone.length === 0) return;
  const closed = new Set(gone.map((key) => splitHeadKey(key).url));
  for (const key of gone) refusals.delete(key);
  rememberReviewers(ctx);
  for (const url of closed) showStartRefusals(ctx, url);
}

/**
 * The one line the board shows while some pull request cannot be claimed for review, or runs without a claim (A11-172), or null: only a machine with a reviewer on has one.
 * @param ctx the pool
 */
export const claimWarningOf = (ctx: PoolContext): string | null => (ctx.reviewerState === "on" ? claimWarning(ctx.pullReads.values()) : null);

/** The key under which a sweep remembers it said the open pull requests cannot be listed (it shares `refusedHeads`, whose keys are `url@head`, so it can name no head). */
const UNLISTABLE = "unlistable";

/**
 * WITH REVIEWS REQUIRED AND THE REVIEWER OFF (A11-161), the sweep still lists the open pull requests of the repositories the org holds, through the code host, so each shows "waiting on the
 * reviewer (off)": it reads no review and starts nothing. It lists only what the gate names (`reviewedRepositoriesOf`): where the gate does not load (the reason a reviewer may be off) it says so
 * once, and the runs' own pull requests still show the line from the queue (`pullReviewsOf`). Does nothing when reviews are not required: nothing extra is shown anywhere. A gate that does not load is said once, since it does not load the next time either. A repository that could not be listed keeps what it showed until the next sweep reads it.
 * @param ctx the pool
 */
async function listWhileOff(ctx: PoolContext): Promise<void> {
  const { offPulls } = ctx;
  if (ctx.reviewerState !== "off-required") return;
  const repositories = await reviewedRepositoriesOrSay(ctx);
  if (repositories === null) return;
  const { listed, unlisted } = await listOffPulls(ctx, repositories);
  if (!unlisted) offPulls.clear();
  for (const url of listed) offPulls.add(url);
}

/**
 * The repositories the gate names, or null when they cannot be read: that is said once, and asked again on the next sweep.
 * @param ctx the pool
 */
async function reviewedRepositoriesOrSay(ctx: PoolContext): Promise<string[] | null> {
  const { settings } = ctx;
  try {
    return reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, ctx.deps.originRun));
  } catch (err) {
    sayUnlistable(ctx, err);
    return null;
  }
}

function sayUnlistable(ctx: PoolContext, err: unknown): void {
  if (!ctx.refusedHeads.has(UNLISTABLE)) log(`reviews are required and the reviewer is off, and the open pull requests cannot be listed for the board: ${messageOf(err).split("\n")[0]}`);
  ctx.refusedHeads.add(UNLISTABLE);
}

async function listOffPulls(ctx: PoolContext, repositories: readonly string[]): Promise<Readonly<{ listed: Set<string>; unlisted: boolean }>> {
  const listed = new Set<string>();
  let unlisted = false;
  for (const repository of repositories) {
    if (await addOffPullsOf(ctx, repository, listed)) unlisted = true;
  }
  return { listed, unlisted };
}

async function addOffPullsOf(ctx: PoolContext, repository: string, listed: Set<string>): Promise<boolean> {
  const urls = await ctx.codeHost.openPullUrlsOf(repository);
  if (urls === null) {
    log(`${repository}: its open pull requests could not be listed, so the board looks again on the next sweep`);
    return true;
  }
  for (const url of urls) listed.add(url);
  return false;
}

/**
 * The line each open pull request the board opened for a ticket on the queue reads as, with no read of GitHub: `text` for each, whatever phase its run is in (`boardPullsOf`).
 * @param ctx the pool
 * @param text the line each pull request reads as
 */
const queueLines = (ctx: PoolContext, text: string): [string, string][] => boardPullsOf(ctx.store.get(), ctx.settledPulls).map(({ url }): [string, string] => [url, text]);

/**
 * The review line of each open pull request, by its url, as the board words it (A11-119, A11-161). With a reviewer on, the review state the pool read. With reviews required and the reviewer
 * off, "waiting on the reviewer (off)" for each pull request the sweep listed and each of a run's. With no reviewer and no requirement, "awaiting your review" for each of a run's open pull
 * requests, and nothing else: people review there. A pull request of the board's that the reviewer has not read yet is listed too, so the map has every open pull request of every ticket in any phase.
 * @param ctx the pool
 */
export function pullReviewsOf(ctx: PoolContext): Record<string, string> {
  switch (ctx.reviewerState) {
    case "on": return Object.fromEntries(withBoardHolds(ctx, [...queueLines(ctx, NOT_READ_LINE), ...[...ctx.pullReads].map(([url, read]): [string, string] => [url, pullReviewText(read)])]));
    case "off-required": return Object.fromEntries([...[...ctx.offPulls].map((url): [string, string] => [url, REVIEWER_OFF_LINE]), ...queueLines(ctx, REVIEWER_OFF_LINE)]);
    case "none": return Object.fromEntries(queueLines(ctx, AWAITING_PERSON_LINE));
  }
}

/**
 * The reviewers of pull requests that have merged or closed, and of the verdicts still awaiting a close, asked on the server's own sweep (every
 * `FEEDBACK_MS`), not on `watchFeedback`: a merged run leaves the watch, and a `ticket:review` reviewer has no run at all. Each pull request the pool
 * remembers, and each the session lists, has its state read: a merged or closed one is retired (its workspaces, then its checkout, then what is
 * remembered of it), while an open one is left, and one whose state cannot be read is asked again next sweep. A pull request whose head carries an approval is retired too, so what is remembered of it goes when it merges. What is remembered of a pull request is forgotten only once its workspaces and checkout are gone, so until then the next sweep retries it.
 * @param ctx the pool
 */
export async function releaseReviewers(ctx: PoolContext): Promise<void> {
  const { closing, reviewer, reviewerRereviewed, reviewerStarted } = ctx;
  if (reviewer === undefined) return;
  for (const [key, ref] of untilStop([...closing])) await closeAwaitingVerdict({ closing, reviewer, key, ref });
  const pulls = new Set([...reviewerStarted, ...reviewerRereviewed, ...ctx.reviewerMemory.carried.keys()].map((key) => key.slice(0, key.lastIndexOf("@"))));
  for (const url of [...reviewHeldPulls(ctx.settings.stateDir), ...(await reviewer.listedPulls())]) pulls.add(url);
  for (const [key, { blocked }] of ctx.reviewerReposts) if (blocked?.misses !== undefined) pulls.add(key.slice(0, key.lastIndexOf("@")));
  for (const url of untilStop(pulls)) await retireIfClosed({ ctx, reviewer, url });
}

async function closeAwaitingVerdict({ closing, reviewer, key, ref }: Readonly<{ closing: Map<string, ReviewerRef>; reviewer: ReviewerPort; key: string; ref: ReviewerRef }>): Promise<void> {
  const answer = await reviewer.close(ref);
  if ("refusal" in answer) log(answer.refusal);
  if ("refusal" in answer || answer.state !== "busy") closing.delete(key);
}

async function retireIfClosed({ ctx, reviewer, url }: Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string }>): Promise<void> {
  const state = await ctx.codeHost.readPullState(url);
  if (state === null) {
    log(`${url}: its state could not be read, so its reviewer is kept; the next sweep asks again`);
    return;
  }
  if (state === "OPEN") return;
  if (!(await settleClosedReviewHold(ctx, url, state))) return;
  await retireReviewerOf({ ctx, reviewer, url });
}

async function retireReviewerOf({ ctx, reviewer, url }: Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string }>): Promise<void> {
  const answer = await reviewer.retire(url);
  if ("refusal" in answer) {
    log(answer.refusal);
    return;
  }
  if (answer.report !== null) log(answer.report);
  forgetPull(ctx, url);
}

/**
 * Drops what the pool remembers of a pull request: its `url@head` keys (started, resumed, re-posts, re-reviewed, looks, carried approvals) and any verdict still awaiting its close.
 * @param ctx the pool
 * @param url the pull request's address
 */
export function forgetPull(ctx: PoolContext, url: string): void {
  const { closing, reviewerReposts, reviewerRereviewed, reviewerResumed, reviewerStarted } = ctx;
  const ofPull = (key: string) => key.startsWith(`${url}@`);
  [...reviewerStarted, ...reviewerResumed, ...reviewerReposts.keys(), ...reviewerRereviewed].forEach((key) => {
    if (ofPull(key)) forgetHeadKey(ctx, key);
  });
  for (const key of [...closing.keys()]) if (ofPull(key)) closing.delete(key);
  for (const key of [...ctx.reviewerMemory.carried.keys()]) if (ofPull(key)) ctx.reviewerMemory.carried.delete(key);
  rememberReviewers(ctx);
}

function forgetHeadKey(ctx: PoolContext, key: string): void {
  const { reviewerDropped, reviewerReposts, reviewerRereviewed, reviewerResumed, reviewerStarted } = ctx;
  if (reviewerStarted.has(key)) reviewerDropped.add(key);
  if (reviewerRereviewed.has(key)) reviewerDropped.add(rereviewKey(key));
  reviewerStarted.delete(key);
  ctx.reviewerMemory.unclaimed.delete(key);
  ctx.reviewerMemory.looks.delete(key);
  reviewerResumed.delete(key);
  reviewerReposts.delete(key);
  reviewerRereviewed.delete(key);
}
