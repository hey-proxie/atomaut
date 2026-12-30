/**
 * The first start of a reviewer for a pull request's head, and the start attempts that follow it: what a start is given as its brief, how a refusal or a claim is answered, and the pool's memory of the reviewers it started.
 */
import { herdrStartRefusalReason } from "../../agents/herdr-agents.ts";
import { attempt } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { ReviewBodyLine, ReviewBrief, StartHow } from "../../plugins/contracts/reviewer.types.ts";
import { REVIEW_LEASE_MS } from "../../ticket-port/review-claim.ts";
import { withoutAutomaticAnswers } from "../auto-answers/entry.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { parsePull } from "../board-view/pull-url.ts";
import { diffLines } from "../board-view/ticket-change.ts";
import { isSummonedByPerson } from "../decisions/answered-question.ts";
import { withoutBoardRecords } from "../decisions/board-records.ts";
import { isLinksOnly } from "../decisions/decisions-change.ts";
import { decisionsOf, hasDecisionsSection, unsupportedClaims } from "../decisions/ticket-decisions.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { holdingClaim, waitKept } from "../host-pressure/pool-fit.ts";
import type { Wait } from "../host-pressure/pool-fit.types.ts";
import { ticketRunKeys } from "../host-pressure/run-keys.ts";
import { claimWaitsHeardBy, NEXT_TRY_WORDS } from "../outside-calls/claim-retry.ts";
import { isStaleHold, paperworkHold } from "../paperwork/gate.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Look, ReviewerMemory } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import { isReviewPostedAt, readReviewerMemory, writeReviewerMemory } from "../reviewer-port/reviewer-port.ts";
import { recordStart } from "../reviewer-port/reviewer-restarts.ts";
import { isStartingOnFallback } from "../reviewer-stall/record.ts";
import { isAskingNothingOfReviewer } from "../round-limits/standoff-words.ts";
import { endLeftOf, listReviewerScopes } from "../run-scope/end-reviewer-scopes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { reviewerUnits } from "./end-reviewer.ts";
import { bodyOf, briefOf } from "./review-brief.ts";
import type { Answers, CleanStartRequest, EndingStart, FreshLook, GreenGapRequest, KeptStart, NextTry, NoRestart, NoRestartQuery, RecordedStart, RecordStartRequest, RefusedStartRequest, ReviewedHead, StartAction, StartAgainRequest, StartAnswer, StartAnswerRequest, StartKind, StartWithRequest, UnclaimedPart } from "./reviewer-start-attempts.types.ts";
export { bodyOf, briefOf } from "./review-brief.ts";


/**
 * Writes what the reviewers remember, after taking in what `ticket:review` recorded since the pool last read the file: a write of the pool's copy alone would drop it, and the pool would then start a second reviewer on that head. A file that cannot be written is said, and the reviewers carry on for this run.
 * @param context the pool
 */
export const rememberReviewers = (context: PoolContext): void => {
  const { reviewerFile, reviewerMemory, reviewerOn } = context;
  if (!reviewerOn) return;
  adoptRememberedReviewers(context);
  const written = attempt(() => writeReviewerMemory(reviewerFile, reviewerMemory));
  if (written.ok) keepFileHeads(context, reviewerMemory.heads);
  else log(`${reviewerFile} cannot be written, so a restart may start a reviewer again: ${messageOf(written.error)}`);
};

/** The most replies a re-review's prompt quotes, the newest: the prompt is one argument of one herdr call, and a head with a long thread must still be asked. */
const MAX_REPLIES_QUOTED = 10;

/**
 * The key under which a dropped re-review is kept in `reviewerDropped`, which keys a first start by `url@head` alone: the two are dropped apart.
 * @param key the `url@head` the re-review is kept under, as a first start keys it
 */
export const rereviewKey = (key: string): string => `${key}#rereview`;

const withUnclaimed = (reason: string | undefined): UnclaimedPart => (reason === undefined ? {} : { unclaimed: reason });


/** How soon after the required checks go green a head with no review is to have its reviewer started (A11-306): the idle gaps of 9 to 22 minutes between a green head and a review were measured on 2026-10-26. */
export const REVIEW_START_LIMIT_MS = 2 * 60_000;

/**
 * The first review of a head: recorded in `reviewerStarted`, under the key `reviewerDropped` has always held it by.
 * @param context the pool
 * @param url the pull request's address
 * @param state the pull request's review state, as read
 */
export const firstReviewKind = async (context: PoolContext, url: string, state: ReviewState): Promise<Omit<StartKind, "counts">> =>
  ({ recorded: context.reviewerStarted, droppedKey: (key) => key, says: "for", brief: await briefOf(context, url, state), adopts: true, body: bodyOf(state) });

/** The lines that differ between the text `before` and the text `after`, trimmed, with the blank lines left out. */
export const changedLines = (before: string, after: string): ReviewBodyLine[] =>
  diffLines(before.trim(), after.trim()).flatMap(({ kind, text }): ReviewBodyLine[] => (kind === "same" || text.trim() === "" ? [] : [{ kind, text }]));

/** Whether the reviewer of the pull request at `url` said it can give no verdict on `head`, in the pool `context`, and nothing has ended that since (HEY-275). */
export const isReviewBlocked = (context: PoolContext, url: string, head: string): boolean => context.reviewerReposts.get(`${url}@${head}`)?.blocked !== undefined;


/**
 * Starts a new reviewer for a head whose reviewer has ended; `counts` says whether herdr's refusal of it counts toward the head's refusal note (A11-241). It does not adopt a pane herdr still lists for the head: that is the reviewer that ended, and the port closes it before it starts the new one. The memory is written by the start.
 * It is the one path of every fresh start (A11-459, A11-485 and A11-496), and it LOOKS AGAIN FIRST (A11-519): a start closes the reviewer before it, so one that was still working, or whose review landed after the sweep read the pull request, would be cut
 * off and paid for twice. It answers `skipped` with the reason, and starts nothing, when {@link noRestartFor} finds one, or when `stillOwed`, a caller's own last look, says the head is owed none (`file`). The brief is made before that look, since it reads the tracker (HEY-207) and a review can land during a slow read.
 * `context` is the pool, `port` the reviewer, and `url` and `state` the pull request at the head. `isStillEnded` is a caller's own word that the reviewer's turn is still over, asked in place of `settled` (HEY-550). `stuck` replaces a reviewer stopped on a dialog it cannot answer (A11-496), which the port reads as working, since it has not exited.
 * `rereview` is what the reviewer before it was told had answered a review (HEY-250), which this one is told again. `answers` is what a person answered to the ask the door refused for this head (HEY-146): the fresh reviewer is then briefed as a block's re-review, with it, though its start stays a first review's. They are read before the start, which records a look that drops the ask.
 */
export async function startAgain({ ctx: context, port, url, state, counts, stillOwed, isStillEnded, stuck, answers, rereview }: StartAgainRequest): Promise<StartAnswer> {
  const isPosted = (reviews: ReviewState["reviews"]): boolean => isReviewPostedAt(reviews, state.head);
  const first = await firstReviewKind(context, url, state);
  return startOnLookingAgain({ ctx: context, reviewer: port, url, state }, { posted: isPosted, stillOwed, isStillEnded, stuck }, async () => {
    const briefed = rereview === undefined ? first.brief : { ...first.brief, rereview };
    const brief = answers === undefined ? briefed : rereviewBrief(first.brief, heldBy(context, url), { ...answers, decided: decisionsChangeSince(context.reviewerMemory.looks.get(`${url}@${state.head}`), heldBy(context, url)) });
    return startWith({ ctx: context, reviewer: port, url, state, kind: { ...first, brief, adopts: false, counts, restarts: true } });
  });
}

/** The refusal of a fresh restart, by pool and pull request, for the look that made it: its `PullRead` carries it as a first start's, so a checkout that fails on a restart is seen too (HEY-262). */
const restartRefusals = new WeakMap<PoolContext, Map<string, string>>();

export const restartRefusalsOf = (context: PoolContext): Map<string, string> => {
  const held = restartRefusals.get(context) ?? new Map<string, string>();
  restartRefusals.set(context, held);
  return held;
};

/**
 * Makes the `start` of a fresh reviewer for the head of `on`, unless {@link noRestartFor} or the caller's last look says the head is owed none now, which is answered as `skipped`.
 * The paperwork (HEY-375) is read first, so the time that takes does not fall between the look and the start.
 * @param on the reviewed head, in the pool
 * @param on.ctx the pool
 * @param on.reviewer the reviewer port
 * @param on.url the pull request's address
 * @param on.state the pull request's review state at the head
 * @param look what the fresh start looks again at
 * @param look.posted whether the verdict is among the reviews at the head
 * @param look.stillOwed the caller's last look, which says whether the head is still owed a verdict
 * @param look.isStillEnded the caller's own word that the reviewer's turn is still over, asked in place of `settled`
 * @param look.stuck whether the reviewer being replaced is stopped on a dialog
 * @param start starts the reviewer, once the look finds it owed
 */
export async function startOnLookingAgain({ ctx: context, reviewer, url, state }: ReviewedHead, { posted, stillOwed, isStillEnded, stuck }: FreshLook, start: StartAction): Promise<StartAnswer> {
  if (isStillBlockedAt(context, url, state)) return { refusal: null, tookOver: null, skipped: "review-blocked" };
  if (await paperworkHoldOf(context, url, state) !== null) return { refusal: null, tookOver: null, skipped: "paperwork" };
  const skipped = await noRestartFor(context, reviewer, { ref: { pr: url, head: state.head }, posted, isStillEnded, stuck }) ?? (await stillOwed?.() === false ? "file" : null);
  if (skipped === "posted") forgetPostedHead(context, url, state.head);
  if (skipped !== null) return { refusal: null, tookOver: null, skipped };
  const started = await start();
  if (started.refusal !== null) restartRefusalsOf(context).set(url, started.refusal);
  return started;
}

/** Forgets, in the pool `context`, the repost record of `url` at `head`, whose review was posted while a fresh reviewer was owed it, and says so: the head owes nothing (A11-519). */
function forgetPostedHead(context: PoolContext, url: string, head: string): void {
  if (context.reviewerReposts.delete(`${url}@${head}`)) rememberReviewers(context);
  log(`${url}: a review at ${head.slice(0, 8)} was posted meanwhile, so no fresh reviewer is started`);
}

/**
 * Why a fresh reviewer for `ref` (its pull request and head) is not to start now, or null when it is (A11-519): in this order, the `port`'s reviewer is working again, or the pull request read afresh through the pool `context` (never the
 * sweep's shared read, A11-365) cannot be read, has moved to another head (which gets its own first review), or has the verdict `posted` there. A caller with `isStillEnded` is asked that in place of `settled`, which calls a reviewer
 * working for minutes after its turn (HEY-550). A reviewer `stuck` on a dialog is not asked whether it works (A11-496). It changes nothing.
 */
async function noRestartFor(context: PoolContext, port: ReviewerPort, { ref, posted, isStillEnded, stuck }: NoRestartQuery): Promise<NoRestart | null> {
  const hasEnded = isStillEnded ?? (async () => await port.settled(ref) !== "working");
  if (stuck === undefined && !await hasEnded()) return "working";
  const fresh = await context.codeHost.readReviewState(ref.pr, { fresh: true });
  if (fresh === null) return "unread";
  if (fresh.head !== ref.head) return "moved";
  return posted(fresh.reviews) ? "posted" : null;
}

/**
 * Starts the reviewer for `url` at `head` (A11-119's one start path, and A11-156's re-review by the same path). Recorded BEFORE the start, so an instance stopped while the reviewer starts never
 * starts it again for this head; a refusal un-records it. A first review adopts one herdr already lists for this head, where a re-review has none to adopt. The port claims the head for
 * this instance first (A11-149), so a head another instance holds is refused here. A refusal is said once per `url@head`, so a sweep every few minutes does
 * not repeat it for a pull request that stays red. Each start that went ahead is counted for the restart figure, a restart when `kind` says so (A11-519), and written with the memory, so a restart of the board keeps the hour's count.
 * A reviewer herdr already lists for the head is adopted, and takes nothing more of the host; one to be started waits until it fits it, and is then not recorded as started (HEY-143). `context` is the pool and `reviewer` the port it starts it for.
 * A refusal is counted before the memory is written, so a restart keeps the count. `state` gives the head, and a head whose paperwork is incomplete starts none (HEY-375).
 */
export async function startWith({ ctx: context, reviewer, url, state, kind }: StartWithRequest): Promise<StartAnswer> {
  const [{ head }, key] = [state, `${url}@${state.head}`];
  const dropped = kind.droppedKey(key);
  const adopted = kind.adopts && await reviewer.live({ pr: url, head });
  const skipped = adopted ? null : await startSkipOf(context, url, state);
  if (skipped !== null) return { refusal: null, tookOver: null, skipped };
  const { recordedBefore, earlierLook } = recordedStartOf(context, { url, head, kind, adopted });
  context.reviewerDropped.delete(dropped);
  rememberReviewers(context);
  const started = adopted ? null : await startEndingEarlier({ ctx: context, reviewer, url, head, brief: kind.brief });
  return answerOfStart(context, { url, head, kind, started, recordedBefore, earlierLook });
}

/**
 * Starts, through `reviewer` on the pool `context`, the reviewer of `url` at `head` with `brief`, and once it went ahead, ends what the reviewer it replaced left running (HEY-559), since the port closes an earlier head's pane
 * inside the start. The scopes are listed before the start, so the new reviewer's is not among them.
 */
async function startEndingEarlier({ ctx: context, reviewer, url, head, brief }: EndingStart): ReturnType<ReviewerPort["start"]> {
  const earlier = await listReviewerScopes(context, reviewerUnits(context, { reviewer, pr: url }));
  const started = await holdingClaim(context, reviewLabel(url), () => reviewer.start({ pr: url, head }, brief, ...howOf(context, url, `${url}@${head}`)));
  if (!("refusal" in started)) await endLeftOf(context, earlier);
  return started;
}

/** Why no reviewer is to be started on `context` for the head of `state` of `url`: its paperwork is incomplete, or it does not fit the host yet; null when one is. */
async function startSkipOf(context: PoolContext, url: string, state: ReviewState): Promise<NoRestart | null> {
  if (await paperworkHoldOf(context, url, state) !== null) return "paperwork";
  return reviewerWait(context, url, state.head) === null ? null : "fit";
}

function answerOfStart(context: PoolContext, { url, head, kind, started, recordedBefore, earlierLook }: StartAnswerRequest): StartAnswer {
  const key = `${url}@${head}`;
  const refusal = started !== null && "refusal" in started ? started.refusal : null;
  const counted = kind.counts && shouldCountStartRefusal(context, key, refusal);
  if (started === null) {
    if (counted) rememberReviewers(context);
    return { refusal: null, tookOver: null };
  }
  if (!("refusal" in started)) return startedCleanOf(context, { url, head, started, kind });
  return refusedStartOf(context, { url, head, kind, started, recordedBefore, earlierLook });
}

/** How the reviewer of the head `key` of `url`, in the pool `context`, is started (contract 2.4 and 2.6), as the arguments after its brief: none when it starts as usual and no sweep listens for its claim's wait (HEY-337). */
function howOf(context: PoolContext, url: string, key: string): [] | [StartHow] {
  const claimWaits = claimWaitsHeardBy(context, url);
  const how: StartHow = { ...(isStartingOnFallback(context.settings.stateDir, key) && { fallback: true as const }), ...(claimWaits !== undefined && { claimWaits }) };
  return Object.keys(how).length === 0 ? [] : [how];
}

/**
 * The look a start of `head` of `url` records in the pool `context` before it starts the reviewer, and what an earlier start left: whether the head was recorded before this one,
 * the look that recorded it, and the look this start writes -- the brief's decisions when a run holds the pull request, the lines of the ticket's Decisions
 * that summoned a re-review (A11-290), and the stand-in a `kind` stands in for (HEY-145). `briefed` is what the reviewer started here reads (HEY-325): an `adopted` one was not started here, so what it read is not known. The decisions a start was briefed with are known only when a run holds the pull request: with none, the brief carries no ticket, and a later change cannot be told from the first sight of them.
 */
function recordedStartOf(context: PoolContext, { url, head, kind, adopted }: RecordStartRequest): RecordedStart {
  const key = `${url}@${head}`;
  const { looks } = context.reviewerMemory;
  const recordedBefore = kind.recorded.has(key);
  const earlierLook = looks.get(key);
  kind.recorded.add(key);
  const decisions = heldBy(context, url) === undefined ? {} : { decisions: kind.brief.decisions ?? "", plan: kind.brief.planDecisions ?? "" };
  const stoodIn = kind.standsIn === true ? earlierLook : undefined;
  const look = stoodIn === undefined ? freshLook(context.now(), kind, decisions) : standInLook(stoodIn, context.now());
  looks.set(key, briefedLook(withAnsweredAsk(look, earlierLook), adopted ? undefined : decisions.decisions));
  return { recordedBefore, earlierLook };
}

/**
 * What a start of `head` of `url` the port started with no refusal records in the pool `context`, and the answer the look carries: why the reviewer has no claim,
 * kept with the start so the board keeps saying so across a restart (A11-172), the head its seat's reviewer was started for, the seat's keys on the fit,
 * the line the start said, the green gap a fresh head's start asks for, and the taken-over claim (A11-149). `kind` says what was started and how, and
 * `started` is what the port answered for it. The port recorded the head its seat's reviewer was started for, and it is written now, so a restart reads that reviewer as live.
 */
function startedCleanOf(context: PoolContext, { url, head, started, kind }: CleanStartRequest): StartAnswer {
  const key = `${url}@${head}`;
  if (started.unclaimed === undefined) context.reviewerMemory.unclaimed.delete(key);
  else context.reviewerMemory.unclaimed.set(key, started.unclaimed);
  keepStart(context, { key, seat: started.label, restart: kind.restarts === true });
  context.fit.reviewerKeys.set(runUnitName(started.label), reviewerKeys(context, url));
  rememberReviewers(context);
  log(`${url}: started ${started.label} ${kind.says} ${head.slice(0, 8)}`);
  if (kind.recorded === context.reviewerStarted) sayGreenGap(context, { url, head, key });
  if (started.tookOver !== undefined) log(`${url}: ${started.tookOver}`);
  return { refusal: null, tookOver: started.tookOver ?? null, label: started.label, ...withUnclaimed(started.unclaimed) };
}

/** Counts the start of `key` in `context`, a restart when `restart` says so, and keeps with its look the `seat` its reviewer was started in, so its review is still counted once the seat is given up (HEY-341). */
function keepStart(context: PoolContext, { key, seat, restart }: KeptStart): void {
  recordStart(context.reviewerMemory.starts, { key, at: context.now(), restart });
  const { looks } = context.reviewerMemory;
  const look = looks.get(key);
  if (look !== undefined) looks.set(key, { ...look, seat });
}

/**
 * What a start of `head` of `url` the port refused says and rolls back in the pool `context`: what an earlier start recorded is put back when this one is
 * refused, so the body it saw is still the one a later look compares with, and the refusal is said once per `url@head`, so a sweep every few minutes does
 * not repeat it for a pull request that stays red (A11-149). `kind` says what was started and how, `started` is the refusal the port answered, and
 * `recordedBefore` and `earlierLook` are what the start recorded before it was refused.
 */
function refusedStartOf(context: PoolContext, { url, head, kind, started, recordedBefore, earlierLook }: RefusedStartRequest): StartAnswer {
  const { refusedHeads, reviewerDropped } = context;
  const { looks } = context.reviewerMemory;
  const key = `${url}@${head}`;
  const dropped = kind.droppedKey(key);
  if (!recordedBefore) { kind.recorded.delete(key); reviewerDropped.add(dropped); }
  if (earlierLook === undefined) looks.delete(key);
  else looks.set(key, earlierLook);
  rememberReviewers(context);
  if (!refusedHeads.has(dropped)) { refusedHeads.add(dropped); log(errorLine(`${started.refusal}${nextTryOf({ unclaimed: started.unclaimed, restarts: kind.restarts })}`, { code: "reviewer-start-failed", ticket: heldBy(context, url)?.ticket.key })); }
  return { refusal: started.refusal, tookOver: null, ...withUnclaimed(started.unclaimed) };
}

/** When a refused start is tried again, for the log (HEY-337): said of a claim that could not be made (`unclaimed`), except for a fresh reviewer for an ended one (`restarts`), whose next try has a time of its own. PURE. */
const nextTryOf = ({ unclaimed, restarts }: NextTry): string => (unclaimed === undefined || restarts === true ? "" : NEXT_TRY_WORDS);

/** The look of a start of `kind` at `at` that stands in for none, with the `decisions` known of its brief. It keeps the lines of the ticket's Decisions that summoned a re-review, so that one that stays not convinced after them can be shown to the planner (A11-290). PURE. */
function freshLook(at: number, kind: StartKind, decisions: Pick<Look, "decisions" | "plan">): Look {
  const { rereview } = kind.brief;
  const decided = (rereview?.decisions ?? []).filter(({ kind: change }) => change === "added").map(({ text }) => text).join("\n");
  return { at, body: kind.body, ...decisions, ...(decided !== "" && { decided }), ...(rereview !== undefined && { rereview }) };
}

/** `look`, keeping the ask `earlier` held, or had kept, when a person's answer summons this start, so a start that ends with no verdict leaves the question standing (HEY-466). PURE. */
function withAnsweredAsk(look: Look, earlier: Look | undefined): Look {
  const ask = earlier?.asked === undefined ? earlier?.answeredAsk : { text: earlier.asked, at: earlier.askedAt ?? earlier.at };
  return ask === undefined || !isSummonedByPerson(look) ? look : { ...look, answeredAsk: ask };
}

/** `look` with the Decisions its reviewer was started with, `briefed`, where this start knows them (HEY-325). PURE. */
const briefedLook = (look: Look, briefed: string | undefined): Look => (briefed === undefined ? look : { ...look, briefed });

/** The look of a re-review started at `startedAt` that stands in for the one `look` is of: that one's, so what its brief did not tell is still new (HEY-145), less the question the door would not post. PURE. */
const standInLook = (look: Look, startedAt: number): Look => ({ ...withoutKeys(look, "asked", "askedAt", "answeredAt", "refusedOver", "briefed"), startedAt });

/** The keys the peaks of a reviewer of `url` on the board of `context` are kept under (HEY-143): its ticket's kind when a run holds the pull request, else its repository's. */
function reviewerKeys(context: PoolContext, url: string): string[] {
  const held = heldBy(context, url);
  if (held !== undefined) return ticketRunKeys("reviewer", held, Object.keys(context.settings.clones));
  return [`run:reviewer:${parsePull(url)?.repo ?? "unknown"}`];
}

/** Why the reviewer of `url` at `head` on the board of `context` waits to fit the host, said once for a head, or null when it starts (HEY-143). */
export function reviewerWait(context: PoolContext, url: string, head: string): Wait | null {
  const wait = waitKept(context, reviewLabel(url), { role: "reviewer", keys: reviewerKeys(context, url) });
  const said = `${url}@${head}`;
  if (wait === null || context.fit.said.has(said)) return wait;
  context.fit.said.add(said);
  log(`${url}: its reviewer at ${head.slice(0, 8)} ${wait.wait}`);
  return wait;
}

/** What the wait of a reviewer of `url` is kept under. PURE. */
export const reviewLabel = (url: string): string => `a review of ${pullLabel(url)}`;

/**
 * Counts a start that came to `refusal` for `key` (`url@head`), or clears the count when it started (`refusal` null) (A11-241). Only herdr's own refusal to start an agent counts (`herdrStartRefusalReason`): any other refusal
 * is something else in the way, and ends the run of herdr's. The same reason as last time adds one; a different reason starts again at 1. Returns whether the memory changed, for the caller to write.
 * @param context the pool
 * @param key the `url@head` the start is for
 * @param refusal what the start was refused with, or null when it started
 */
function shouldCountStartRefusal(context: PoolContext, key: string, refusal: string | null): boolean {
  const { refusals } = context.reviewerMemory;
  const reason = refusal === null ? null : herdrStartRefusalReason(refusal);
  if (reason === null) return refusals.delete(key);
  const before = refusals.get(key);
  refusals.set(key, { reason, count: before?.reason === reason ? before.count + 1 : 1 });
  return true;
}

/**
 * Says how long after its checks were first read green a head's reviewer started, and that it was late when it was past {@link REVIEW_START_LIMIT_MS}, so the idle gaps show in the log (A11-306). Forgets the head's green.
 * @param context the pool
 * @param on the pull request's address, the head the reviewer started for, and its key
 * @param on.url the pull request's address
 * @param on.head the head the reviewer started for
 * @param on.key the `url@head` of the head
 */
function sayGreenGap(context: PoolContext, { url, head, key }: GreenGapRequest): void {
  const seen = context.greenSeen.get(key);
  context.greenSeen.delete(key);
  if (seen === undefined) return;
  const gap = context.now() - seen;
  log(`${url}: the reviewer started ${Math.round(gap / 1000)} s after the checks of ${head.slice(0, 8)} were first read green${gap > REVIEW_START_LIMIT_MS ? `, later than the ${REVIEW_START_LIMIT_MS / 60_000} minutes it is to start within` : ""}`);
}

/**
 * The brief of a re-review (A11-156, A11-235, A11-250): the ticket's brief, and what answered the review. A reply or a new description line that claims a person decided something is `unsupported` unless it links the
 * ticket, and a ticket that states no decisions supports none (`ticketUrl` null); what the person's session answered (`session`) is the board's own record, and is never one. Only the replies the brief quotes are checked, so a long thread cannot make the prompt too long to start. `askedDecision` says the review answered was the reviewer's `needs a decision` comment and no block (HEY-82).
 * `brief` is the ticket's, `held` the run that holds the pull request, and `replies`, `changed`, `decided` and `amended` what answered the review.
 */
export function rereviewBrief(brief: ReviewBrief, held: Entry | undefined, { replies, changed, decided, amended, session, askedDecision }: Answers): ReviewBrief {
  const ticketUrl = held !== undefined && hasDecisionsSection(withoutAutomaticAnswers(held.ticket.description)) ? held.ticket.url : null;
  const quoted = [...replies, ...session].slice(-MAX_REPLIES_QUOTED);
  const claimed = [...quoted.filter((reply) => !session.includes(reply)).map(({ text }) => text), ...changed.filter(({ kind }) => kind === "added").map(({ text }) => text)];
  const unsupported = unsupportedClaims(claimed, ticketUrl);
  return { ...brief, rereview: { replies: quoted, ...(changed.length > 0 && { body: changed }), ...(decided.length > 0 && { decisions: decided }), ...(amended.length > 0 && { planDecisions: amended }), ...(unsupported.length > 0 && { unsupported }), ...(askedDecision && { askedDecision }) } };
}

/**
 * The lines of the ticket's decisions that changed since `look` (A11-250): for a pull request a run holds, the decisions its ticket states now, against the decisions the head's last start was briefed with. Empty when no run holds the pull request
 * (no ticket is known), or the look is older than decisions were kept and so does not know them: such a head is re-reviewed by a reply or the body only. The deciding agent's decision to uphold the review is no change the reviewer is asked about: the worker answers the review (A11-553). Nor are the board's records of links alone (HEY-365): they answer no review.
 * @param look the head's last look, if any
 * @param held the run that holds the pull request, if one does
 */
export function decisionsChangeSince(look: Look | undefined, held: Entry | undefined): ReviewBodyLine[] {
  if (held === undefined || look?.decisions === undefined) return [];

  const now = decisionsOf(held.ticket.description) ?? "";
  const lines = changedLines(withoutBoardRecords(look.decisions, held.boardRecords), withoutBoardRecords(now, held.boardRecords)).filter(({ text }) => !isAskingNothingOfReviewer(text));
  return areLinksOnly(lines) ? [] : lines;
}

/** Whether the changed `lines` of the Decisions only record links. PURE. */
function areLinksOnly(lines: readonly ReviewBodyLine[]): boolean {
  const of = (kind: ReviewBodyLine["kind"]): string[] => lines.filter((line) => line.kind === kind).map(({ text }) => text);
  return isLinksOnly({ added: of("added"), removed: of("removed") });
}

/**
 * Takes in what the reviewer memory file says and the pool does not: a start `ticket:review` made, its `url@head` and its seat's head. The latest sighting of each instance is taken from the pool's copy or the file's, since `ticket:review` may have seen a second instance since this pool last wrote; one past the lease says nothing now, so it is neither taken in nor kept.
 * @param context the pool
 */
export function adoptRememberedReviewers(context: PoolContext): void {
  const { reviewerDropped, reviewerFile, reviewerMemory, reviewerRereviewed } = context;
  const { memory } = readReviewerMemory(reviewerFile);
  adoptStartedHeads(context, memory);
  for (const key of memory.rereviewed) if (!reviewerDropped.has(rereviewKey(key))) reviewerRereviewed.add(key);
  adoptWrittenHeads(context, memory);
  for (const [instance, at] of memory.seen) reviewerMemory.seen.set(instance, Math.max(at, reviewerMemory.seen.get(instance) ?? at));
  for (const [instance, at] of reviewerMemory.seen) if (context.now() - at >= REVIEW_LEASE_MS) reviewerMemory.seen.delete(instance);
  adoptUnclaimed(context, memory);
}

/**
 * Takes in the seats' `heads` that another process wrote to the file (HEY-341): one that differs from what the pool `context` last read or wrote there. A head the file still holds from then is old news: the pool's
 * own stands, a newer one and a seat it has since removed alike. Taking it would write the earlier head back, and the reviews of every later head would find no seat.
 */
function adoptWrittenHeads(context: PoolContext, { heads }: ReviewerMemory): void {
  for (const [label, head] of heads) if (context.reviewerFileHeads.get(label) !== head) context.reviewerMemory.heads.set(label, head);
  keepFileHeads(context, heads);
}

/** Keeps in the pool's `reviewerFileHeads` the `heads` the memory file now holds. */
function keepFileHeads({ reviewerFileHeads }: PoolContext, heads: ReadonlyMap<string, string>): void {
  reviewerFileHeads.clear();
  for (const [label, head] of heads) reviewerFileHeads.set(label, head);
}

/**
 * Takes in the heads `memory` says `ticket:review` started that the pool `context` did not: each becomes started, with its look, unless the pool dropped it
 * or had already started it (A11-235). A head the pool holds keeps its own look, which is the newer, and one it un-recorded after a refused start is not brought back.
 */
function adoptStartedHeads(context: PoolContext, memory: ReviewerMemory): void {
  for (const key of memory.started) adoptStartedHead(context, memory, key);
}

function adoptStartedHead(context: PoolContext, memory: ReviewerMemory, key: string): void {
  const { reviewerDropped, reviewerStarted, reviewerMemory } = context;
  if (reviewerDropped.has(key) || reviewerStarted.has(key)) return;
  reviewerStarted.add(key);
  const look = memory.looks.get(key);
  if (look !== undefined && !reviewerMemory.looks.has(key)) reviewerMemory.looks.set(key, look);
}

/**
 * Takes in why a start `ticket:review` made has no claim, for the heads the pool `context` still started: `memory`'s unclaimed reasons for started heads the
 * pool does not already hold a reason for.
 */
function adoptUnclaimed(context: PoolContext, memory: ReviewerMemory): void {
  const { reviewerStarted, reviewerMemory } = context;
  for (const [key, reason] of memory.unclaimed) if (reviewerStarted.has(key) && !reviewerMemory.unclaimed.has(key)) reviewerMemory.unclaimed.set(key, reason);
}

/** {@link isReviewBlocked} on `context` at the head of `state` of `url`, less a paperwork block the description has changed since (HEY-375): that head is checked again. */
export function isStillBlockedAt(context: PoolContext, url: string, state: ReviewState): boolean {
  const blocked = context.reviewerReposts.get(`${url}@${state.head}`)?.blocked;
  return blocked !== undefined && !isStaleHold(blocked, state);
}

/** The list that holds the reviewer of the head of `state` of `url` back for its paperwork on `context` (HEY-375), or null. */
export const paperworkHoldOf = (context: PoolContext, url: string, state: ReviewState): Promise<string | null> => paperworkHold({ ctx: context, url, state, remember: () => rememberReviewers(context) });
