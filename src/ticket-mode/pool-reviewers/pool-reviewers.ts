// @ts-check

import { AWAITING_PERSON_LINE, claimWarning, NOT_READ_LINE, pullReviewText, REVIEWER_OFF_LINE } from "../board-view/pull-review-state.ts";
import { isSamePull as samePull, repositorySlugOf } from "../board-view/pull-url.ts";
import { hasDecisionsSection } from "../decisions/ticket-decisions.ts";
import { didSettleClosedReviewHold, endReviewHolds, reconcileHolds, retryReviewHolds, withBoardHolds } from "../merge-holds/review.ts";
import { reviewHeldPulls } from "../merge-holds/review-told.ts";
import { goingOnWhileClaimsWait } from "../outside-calls/claim-retry.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import { boardPullsOf } from "../pull-reading/kept-pulls.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { recordVerdictNotPosted } from "../queue/queue-transitions.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { acceptanceAsk } from "../review-blocks/ask-worker.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/clone-repositories.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import { isReviewPostedAt, reviewerLogin, reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import { closeReviewer, retireReviewerAndScopes } from "./end-reviewer.ts";
import { isGreenHeadDue } from "./green-head-due.ts";
import { refreshTicketText } from "./pool-held-text.ts";
import type { ClosingLook, OffPulls, OpenPullsNote, OpenUrlsReview, PullLook, PullReading, RepositoryReview, RetireLook, ReviewerLookNote, ReviewerWord, SaidAndRetry, UnpostedLine, UrlsTake, WordLook } from "./pool-reviewers.types.ts";
import { forgetMendedClaimProblems, forgetUnlistedReads } from "./pool-reviewers-forget.ts";
import { bodyChangeSince, decisionsLookOf, leaveIfTaken, oneLookAtATime } from "./rereview-starts.ts";
import { lookAt } from "./reviewer-look.ts";
import { adoptRememberedReviewers, decisionsChangeSince, isReviewBlocked, rememberReviewers, rereviewKey } from "./reviewer-start-attempts.ts";
import type { ReviewedHead } from "./reviewer-start-attempts.types.ts";
import { hasWrittenVerdictSinceStart, shouldKeepBlock } from "./unposted-verdicts.ts";
export { isBodyChangedSinceReview, namedCommitOf, oneLookAtATime, sayOnce } from "./rereview-starts.ts";
export { recordReview, reviewsRecorded, showStartRefusals, startFor } from "./reviewer-look.ts";
export { adoptRememberedReviewers, briefOf, isReviewBlocked, isStillBlockedAt, rememberReviewers, REVIEW_START_LIMIT_MS, reviewLabel } from "./reviewer-start-attempts.ts";
export type { ReviewedHead } from "./reviewer-start-attempts.types.ts";
export { isRefusedOverEarlier, MAX_REPOST_ATTEMPTS, rereviewAgain, rereviewOnAsk, VERDICT_RETRY_MS } from "./unposted-verdicts.ts";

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
function reviewPull(look: Readonly<PullLook>): Promise<Readonly<PullReading> | null> {
  const { ctx: context, reviewer, url, given = {} } = look;
  return oneLookAtATime(context, url, (waited) => lookAt({ ctx: context, reviewer, url, given: waited ? { ...given, state: undefined } : given }));
}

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

/**
 * Every open pull request of the repositories the org holds gets its reviewer on each new head, whatever run it has (A11-119): a head whose checks have
 * settled green is started once, a head with a posted verdict is not, and a new head after requested changes is. It runs on the server's sweep, not on
 * `watchFeedback`, which reads only the pull requests of a watched run: one still running, one that ended `needs-human`, and one a person opened with no run
 * are all reviewed here. It queues no worker round, since a round is for a watched run. Runs only where there is a reviewer; what `ticket:review` started
 * is adopted first, so the two never start a second reviewer for one head. What a pull request showed is forgotten once it is no longer listed, unless a repository could not be listed: then it stays until the next sweep reads it.
 * @param context the pool
 */
export async function reviewNewHeads(context: PoolContext): Promise<void> {
  if (context.reviewer === undefined) return listWhileOff(context);
  adoptRememberedReviewers(context);
  const listed = new Set<string>();
  const unlisted = await reviewEachRepository(context, listed);
  if (!unlisted && !isBoardStopping()) forgetUnlistedReads(context, listed);
  forgetMendedClaimProblems(context);
}

async function reviewEachRepository(context: PoolContext, listed: Set<string>): Promise<boolean> {
  const { settings } = context;
  let isUnlisted = false;
  await goingOnWhileClaimsWait(context, async (take) => {
    const repositories = reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, context.deps.originRun));
    for (const repository of untilStop(repositories)) {
      if (await reviewRepository({ ctx: context, repository, listed, take })) isUnlisted = true;
    }
  });
  return isUnlisted;
}

async function reviewRepository({ ctx: context, repository, listed, take }: Readonly<RepositoryReview>): Promise<boolean> {
  const urls = await context.codeHost.openPullUrlsOf(repository);
  noteOpenPulls(context, repository, { isListed: urls !== null, notDone: "their reviewers are looked at on the next sweep" });
  if (urls === null) return true;
  await reviewOpenUrls({ ctx: context, listed, urls, take });
  return false;
}

async function reviewOpenUrls({ ctx: context, listed, urls, take }: OpenUrlsReview): Promise<void> {
  const { reviewer } = context;
  if (reviewer === undefined) return;
  for (const url of untilStop(urls)) {
    listed.add(url);
    await take(url, () => reviewOpenUrl(context, reviewer, url));
  }
}

/** Tells the rule of repeated reads of `context` whether the open pull requests of `repository` were listed (`isListed`); `notDone` is what follows when they were not. */
function noteOpenPulls(context: PoolContext, repository: string, { isListed, notDone }: OpenPullsNote): void {
  const key = `open-pulls ${repository}`;
  if (isListed) return readAnswered(context, key);
  readMissed(context, { key, service: "github", words: `${repository}: its open pull requests could not be listed, so ${notDone}`, undone: "open pull requests are not listed for their reviewers" });
}

/**
 * One open pull request, looked at by a sweep: its unposted verdict is said when it changes, since a verdict that stays unposted is one line, not one per sweep.
 * @param context the pool
 * @param reviewer the reviewer port
 * @param url the pull request's address
 */
async function reviewOpenUrl(context: PoolContext, reviewer: ReviewerPort, url: string): Promise<void> {
  const before = context.pullReads.get(url)?.unposted ?? null;
  leaveIfTaken(context, url, url);
  const pulled = await reviewPull({ ctx: context, reviewer, url });
  noteReviewerLook(context, url, { isChecked: pulled !== null, nextLook: "sweep" });
  if (pulled === null) return;
  if (pulled.unposted !== null && pulled.unposted !== before) log(`${url}: ${pulled.unposted}`);
}

/** Tells the rule of repeated reads of `context` whether the reviewer of the pull request at `url` was checked (`isChecked`); `nextLook` is what asks again. */
function noteReviewerLook(context: PoolContext, url: string, { isChecked, nextLook }: ReviewerLookNote): void {
  const key = `review ${url}`;
  if (isChecked) return readAnswered(context, key);
  readMissed(context, { key, service: "github", words: `${url}: its reviewer could not be checked, the next ${nextLook} asks again`, undone: "reviewers are not checked" });
}

/**
 * THE FIRST REVIEW OF A GREEN HEAD STARTS WITHIN 2 MINUTES OF ITS CHECKS GOING GREEN (A11-306). `reviewNewHeads` looks at everything about a pull request's reviewer, and its counts (the refusals that ask a person, A11-241, and the re-posts of a verdict, A11-83) are
 * counted per look, so it stays on the feedback cadence; this pass is on a minute and does one thing: it reads each open pull request's state, and looks at the ones whose head is green, has no review and has no reviewer started and no start refused, with the same
 * `reviewPull` and so the same start. A start it makes counts no refusal (`early`), and a head it left is looked at by `reviewNewHeads` as before, so the idle gap of a green head waiting for a sweep is at most this pass's cadence and nothing else changes.
 * A head owed a re-review that found no room is looked at too (HEY-143). Each pull request read is then held from the merge queue, or let back, as its review says (HEY-371).
 * @param context the pool
 */
export async function startGreenReviewers(context: PoolContext): Promise<void> {
  const { reviewer } = context;
  if (reviewer === undefined) return endReviewHolds(context);
  adoptRememberedReviewers(context);
  await goingOnWhileClaimsWait(context, (take) => reviewGreenRepositories(context, take));
  if (!isBoardStopping()) await retryReviewHolds(context);
}

async function reviewGreenRepositories(context: PoolContext, take: UrlsTake["take"]): Promise<void> {
  const { codeHost, settings } = context;
  const repositories = reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, context.deps.originRun));
  for (const repository of untilStop(repositories)) {
    const urls = (await codeHost.openPullUrlsOf(repository)) ?? [];
    for (const url of untilStop(urls)) await take(url, () => reviewGreenHead(context, url));
  }
}

async function reviewGreenHead(context: PoolContext, url: string): Promise<void> {
  const { codeHost, reviewer } = context;
  if (reviewer === undefined) return;
  const state = await codeHost.readReviewState(url);
  if (state === null) return;
  if (await isGreenHeadDue(context, url, state)) {
    leaveIfTaken(context, url, url);
    await reviewPull({ ctx: context, reviewer, url, given: { state, early: true } });
  }
  await reconcileHolds(context, url, state);
}

/**
 * {@link startGreenReviewers} for the pull requests at `urls` alone, because a delivery named them (HEY-287): the same open lists, asked of their repositories only, and the same look. One that is not open in a reviewed repository is left.
 * @param context the pool
 * @param urls the pull requests the delivery named
 */
export async function startGreenReviewersOf(context: PoolContext, urls: readonly string[]): Promise<void> {
  const { reviewer, settings } = context;
  if (reviewer === undefined) return;
  adoptRememberedReviewers(context);
  await goingOnWhileClaimsWait(context, async (take) => {
    const repositories = reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, context.deps.originRun));
    for (const repository of untilStop(repositories)) await reviewNamedIn(context, repository, { urls, take });
  });
}

/**
 * Looks at the green heads of the pull requests of `repository` that are open and among `urls`.
 * @param context the pool
 * @param repository `owner/name`
 * @param delivery what this look is made for
 * @param delivery.urls the pull requests the delivery named
 * @param delivery.take the sweep's way of taking a look
 */
async function reviewNamedIn(context: PoolContext, repository: string, { urls, take }: Readonly<UrlsTake>): Promise<void> {
  const named = urls.filter((url) => repositorySlugOf(url)?.toLowerCase() === repository.toLowerCase());
  if (named.length === 0) return;
  const open = (await context.codeHost.openPullUrlsOf(repository)) ?? [];
  const namedOpen = open.filter((listed) => named.some((asked) => samePull(asked, listed)));
  for (const url of untilStop(namedOpen)) await take(url, () => reviewGreenHead(context, url));
}

/**
 * The one warning line the board shows of its reviewer, or null: that a reviewer which should start is missing (HEY-66), else that some pull request cannot be claimed for review, or runs without a claim (A11-172).
 * @param context the pool
 */
export function claimWarningOf(context: PoolContext): string | null {
  if (context.reviewerMissing !== null) return context.reviewerMissing.sentence;
  return context.reviewerState === "on" ? claimWarning(context.pullReads.values()) : null;
}

/** The key under which a sweep remembers it said the open pull requests cannot be listed (it shares `refusedHeads`, whose keys are `url@head`, so it can name no head). */
const UNLISTABLE = "unlistable";

/**
 * WITH REVIEWS REQUIRED AND THE REVIEWER OFF (A11-161), the sweep still lists the open pull requests of the repositories the org holds, through the code host, so each shows "waiting on the
 * reviewer (off)": it reads no review and starts nothing. It lists only what the gate names (`reviewedRepositoriesOf`): where the gate does not load (the reason a reviewer may be off) it says so
 * once, and the runs' own pull requests still show the line from the queue (`pullReviewsOf`). Does nothing when reviews are not required: nothing extra is shown anywhere. A gate that does not load is said once, since it does not load the next time either. A repository that could not be listed keeps what it showed until the next sweep reads it.
 * @param context the pool
 */
async function listWhileOff(context: PoolContext): Promise<void> {
  const { offPulls } = context;
  if (context.reviewerState !== "off-required") return;
  const repositories = await reviewedRepositoriesOrSay(context);
  if (repositories === null) return;
  const { listed, unlisted } = await listOffPulls(context, repositories);
  if (!unlisted) offPulls.clear();
  for (const url of listed) offPulls.add(url);
}

/**
 * The repositories the gate names, or null when they cannot be read: that is said once, and asked again on the next sweep.
 * @param context the pool
 */
async function reviewedRepositoriesOrSay(context: PoolContext): Promise<string[] | null> {
  const { settings } = context;
  try {
    return reviewedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, context.deps.originRun));
  } catch (error) {
    sayUnlistable(context, error);
    return null;
  }
}

function sayUnlistable(context: PoolContext, error: unknown): void {
  if (!context.refusedHeads.has(UNLISTABLE)) log(`reviews are required and the reviewer is off, and the open pull requests cannot be listed for the board: ${messageOf(error).split("\n", 1)[0]}`);
  context.refusedHeads.add(UNLISTABLE);
}

async function listOffPulls(context: PoolContext, repositories: readonly string[]): Promise<Readonly<OffPulls>> {
  const listed = new Set<string>();
  let isUnlisted = false;
  for (const repository of repositories) {
    if (await addOffPullsOf(context, repository, listed)) isUnlisted = true;
  }
  return { listed, unlisted: isUnlisted };
}

async function addOffPullsOf(context: PoolContext, repository: string, listed: Set<string>): Promise<boolean> {
  const urls = await context.codeHost.openPullUrlsOf(repository);
  noteOpenPulls(context, repository, { isListed: urls !== null, notDone: "the board looks again on the next sweep" });
  if (urls === null) return true;
  for (const url of urls) listed.add(url);
  return false;
}

/**
 * The line each open pull request the board opened for a ticket on the queue reads as, with no read of GitHub: `text` for each, whatever phase its run is in (`boardPullsOf`).
 * @param context the pool
 * @param text the line each pull request reads as
 */
const queueLines = (context: PoolContext, text: string): [string, string][] => boardPullsOf(context.store.get(), context.settledPulls).map(({ url }): [string, string] => [url, text]);

/**
 * The review line of each open pull request, by its url, as the board words it (A11-119, A11-161). With a reviewer on, the review state the pool read. With reviews required and the reviewer
 * off, "waiting on the reviewer (off)" for each pull request the sweep listed and each of a run's. With no reviewer and no requirement, "awaiting your review" for each of a run's open pull
 * requests, and nothing else: people review there. A pull request of the board's that the reviewer has not read yet is listed too, so the map has every open pull request of every ticket in any phase.
 * @param context the pool
 */
export function pullReviewsOf(context: PoolContext): Record<string, string> {
  switch (context.reviewerState) {
    case "on": { return Object.fromEntries(withBoardHolds(context, [...queueLines(context, NOT_READ_LINE), ...[...context.pullReads].map(([url, read]): [string, string] => [url, pullReviewText(read)])])); }
    case "off-required": { return Object.fromEntries([...[...context.offPulls].map((url): [string, string] => [url, REVIEWER_OFF_LINE]), ...queueLines(context, REVIEWER_OFF_LINE)]); }
    case "none": { return Object.fromEntries(queueLines(context, AWAITING_PERSON_LINE)); }
  }
}

/**
 * The reviewers of pull requests that have merged or closed, and of the verdicts still awaiting a close, asked on the server's own sweep (every
 * `FEEDBACK_MS`), not on `watchFeedback`: a merged run leaves the watch, and a `ticket:review` reviewer has no run at all. Each pull request the pool
 * remembers, and each the session lists, has its state read: a merged or closed one is retired (its workspaces, then its checkout, then what is
 * remembered of it), while an open one is left, and one whose state cannot be read is asked again next sweep. A pull request whose head carries an approval is retired too, so what is remembered of it goes when it merges. What is remembered of a pull request is forgotten only once its workspaces and checkout are gone, so until then the next sweep retries it.
 * @param context the pool
 */
export async function releaseReviewers(context: PoolContext): Promise<void> {
  const { closing, reviewer, reviewerRereviewed, reviewerStarted } = context;
  if (reviewer === undefined) return;
  for (const [key, ref] of untilStop(closing.entries().toArray())) await closeAwaitingVerdict({ ctx: context, reviewer, key, ref });
  const pulls = new Set([...reviewerStarted, ...reviewerRereviewed, ...context.reviewerMemory.carried.keys()].map((key) => key.slice(0, key.lastIndexOf("@"))));
  for (const url of [...reviewHeldPulls(context.settings.stateDir), ...(await reviewer.listedPulls())]) pulls.add(url);
  for (const [key, { blocked }] of context.reviewerReposts) if (blocked?.misses !== undefined) pulls.add(key.slice(0, key.lastIndexOf("@")));
  for (const url of untilStop(pulls)) await retireIfClosed({ ctx: context, reviewer, url });
}

async function closeAwaitingVerdict({ ctx: context, reviewer, key, ref }: Readonly<ClosingLook>): Promise<void> {
  const { closing } = context;
  const answer = await closeReviewer(context, reviewer, ref);
  if ("refusal" in answer) log(answer.refusal);
  if ("refusal" in answer || answer.state !== "busy") closing.delete(key);
}

async function retireIfClosed({ ctx: context, reviewer, url }: Readonly<RetireLook>): Promise<void> {
  const state = await context.codeHost.readPullState(url);
  const read = `closing-state ${url}`;
  if (state === null) return readMissed(context, { key: read, service: "github", words: `${url}: its state could not be read, so its reviewer is kept; the next sweep asks again`, undone: "reviewers of merged or closed pull requests are kept" });
  readAnswered(context, read);
  if ((state === "OPEN") || !(await didSettleClosedReviewHold(context, url, state))) return;
  await retireReviewerOf({ ctx: context, reviewer, url });
}

async function retireReviewerOf({ ctx: context, reviewer, url }: Readonly<RetireLook>): Promise<void> {
  const answer = await retireReviewerAndScopes(context, reviewer, { pr: url });
  if ("refusal" in answer) {
    log(answer.refusal);
    return;
  }
  if (answer.report !== null) log(answer.report);
  forgetPull(context, url);
}

/**
 * Drops what the pool remembers of a pull request: its `url@head` keys (started, resumed, re-posts, re-reviewed, looks, carried approvals) and any verdict still awaiting its close.
 * @param context the pool
 * @param url the pull request's address
 */
export function forgetPull(context: PoolContext, url: string): void {
  const { closing, reviewerReposts, reviewerRereviewed, reviewerResumed, reviewerStarted } = context;
  const isOfPull = (key: string) => key.startsWith(`${url}@`);
  for (const key of [...reviewerStarted, ...reviewerResumed, ...reviewerReposts.keys(), ...reviewerRereviewed]) {
    if (isOfPull(key)) forgetHeadKey(context, key);
  }
  for (const key of closing.keys()) if (isOfPull(key)) closing.delete(key);
  for (const key of context.reviewerMemory.carried.keys()) if (isOfPull(key)) context.reviewerMemory.carried.delete(key);
  rememberReviewers(context);
}

function forgetHeadKey(context: PoolContext, key: string): void {
  const { reviewerDropped, reviewerReposts, reviewerRereviewed, reviewerResumed, reviewerStarted } = context;
  if (reviewerStarted.has(key)) reviewerDropped.add(key);
  if (reviewerRereviewed.has(key)) reviewerDropped.add(rereviewKey(key));
  reviewerStarted.delete(key);
  context.reviewerMemory.unclaimed.delete(key);
  context.reviewerMemory.looks.delete(key);
  reviewerResumed.delete(key);
  reviewerReposts.delete(key);
  reviewerRereviewed.delete(key);
}
