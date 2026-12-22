/**
 * Split out of `src/ticket-mode/pool-settle.ts` so every part stays within 500 lines (max-lines burndown, module 52 declarations).,Moved: ATTACH_FAILED, AttachFailure, BatchFailure, BatchGivenUp, FreshChoice, GivenUp, GivenUpMember, GivenUpSettling, HandBack, HandedBackOutcome, MemberHandBack, NOT_COMPLETED_NOTE, NO_PLANS, Placing, asksPerson, attachAmendedPlan, attachBatch, attachFailed, attachFiles, batchAttachFailed, canSendBack, contradictsOutcome, formatRefusalIn, freshPlanners, giveUpBatch, givenUpMember, handBackMember, holdsPersonsWord, holdsPlan, isRoundBeingChecked, memberRecord, parkOrReplan, placeUncloned, planOne, planOneOfBatch, recordBlocking, recordDoneWithoutCompletion, recordOrder, refusedFor, releaseOf, replanThen, sendBackIfAsked, settleCapPlanner, settleFeedbackRound, settleGivenUp, settleReviewed, settleStandoffPlanner, stateOf, unmoved, waitingToRetry, waitingToRetryWrite, wrotePlanned. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  type Entry, replace, type Outcome, type Queue,
} from "./queue/queue-entries-and-outcomes.ts";
import { join } from "node:path";
import {
  forgetRun, log, messageOf, runMembers, runPlace, sameRun, update, updateEach,
} from "./pool-state.ts";
import { ORDER_FILE, OUTCOME_FILE, PLAN_DIR, QUESTION_FILE } from "./worker-files.ts";
import { ATTACH_TRIES, ATTACH_WAITS_MS, isTransient, MS_PER_SECOND } from "./attach-retry.ts";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { closedWorkOf } from "./closed-work-account.ts";
import { type FormatRefusal, sendBack, toSendBack } from "./pool-plan-send-back.ts";
import { planReadOf } from "./queue/queue-decisions.ts";
import { batchPlanDone, finish, noteWorking, park } from "./queue/queue-transitions.ts";
import { resultComment, parseOutcome, QUESTION_CHARS } from "./pool-outcome.ts";
import { toolPinOf } from "./pool-pin.ts";
import {
  escalationItem, escalationReason, questionEscalation, questionText,
} from "./escalation.ts";
import { ticketDir } from "./ticket-paths.ts";
import { closeWorkspaceLater } from "./pool-close.ts";
import {
  copyRefusedPlan, freshPlannerLeft, replanOnce, requeueFreshPlanner,
} from "./pool-replan-once.ts";
import { cloneRefusal, mergeWaits, type Order, parseOrder, unknownRepos } from "./batch-order.ts";
import { type RoundEnd } from "./outcomes/round-end.ts";
import { cloneOnDemand, organisationOf } from "./pool-org-repos.ts";
import { namedIn } from "./org-repos.ts";
import { type PoolContext } from "./pool-context.ts";
import {
  recordPlannerDecision, recordWorkerRoundEnded, settlePlannerRound,
} from "./pool-standoff.ts";
import { recordCapDecision, settleCapRound } from "./pool-cap.ts";
import { isCapPlanner } from "./queue/queue-cap.ts";
import { answersFeedback } from "./feedback-round-end.ts";
import { stoppedRound } from "./pool-feedback-round-end.ts";
import { attemptAsync } from "../lib/attempt.ts";
import {
  appendOutcomes, commentOnce, end, readPlanBack, recordedRound, reportedUnread, roundEndsAt,
  settleFailed, whileHolding,
} from "./pool-settle-m1.ts";
import {
  attachMoved, checksFor, endsWhenUnsent, entryOf, planFiles, plannedTickets, refuseOnce,
  sentBackRefusal, settlePlannerOf,
} from "./pool-settle-m2.ts";

/**
 * Settles a `reviewed` outcome for the run `entry` on the pool `ctx`: a review run's own answer decides what ends it -- the round cap's planner, a stand-off's, feedback's, or the review itself.
 */
export function settleReviewed(ctx: PoolContext, entry: Entry): void {
  if (entry.review === undefined) return refuseOnce(ctx, entry, { refusal: "the worker wrote a reviewed outcome, but its run was not a review run" });
  // The planner's round for a run at the board's round cap decides what happens to the run, and attaches an amended plan, before it ends (A11-343).
  if (isCapPlanner(entry)) return void settleCapPlanner(ctx, entry).catch(settleFailed(entry));
  // The planner's round for a stand-off decides it, and attaches an amended plan, before it ends (A11-290); the worker's ends the stand-off's second route.
  if (entry.standoff?.stage === "planner") return void settleStandoffPlanner(ctx, entry).catch(settleFailed(entry));
  if (answersFeedback(entry)) return void settleFeedbackRound(ctx, entry).catch(settleFailed(entry));
  end(ctx, entry, { kind: "reviewed", prs: entry.review });
  if (entry.standoff?.stage === "worker") recordWorkerRoundEnded(ctx, entry.ticket.key);
}

/** A feedback round ended `reviewed` (HEY-83): one that did nothing for a block that stands is a person's, and any other ends on its word. `ctx` is the pool and `entry` the run. */
const settleFeedbackRound = (ctx: PoolContext, entry: Entry): Promise<void> => whileHolding(ctx, entry, async () => {
  const stopped = await stoppedRound(ctx, entry);
  if (!unmoved(ctx, entry)) return;
  end(ctx, entry, stopped === null ? { kind: "reviewed", prs: entry.review ?? [] } : { kind: "needs-human", reason: stopped });
});

/** Whether the queue of `ctx` still holds the run as `entry` had it, running, or parked with an outcome file corrected since: not stopped, queued again or ended while its reads ran. */
function unmoved(ctx: PoolContext, entry: Entry): boolean {
  const held = ctx.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  return held !== undefined && stateOf(held) === stateOf(entry);
}

/** What of a run says it has not moved: where it is in the queue, its workspace, and when its agent started and it last ended. `entry` is the run. PURE. */
const stateOf = (entry: Entry): string => JSON.stringify([entry.phase, entry.workspace, entry.startedAt, entry.finishedAt]);

/** Whether the end of `entry`'s feedback round is being read now (HEY-83): its worker has said it is done, so nothing that watches a run at work acts on it. `ctx` is the pool. */
export const isRoundBeingChecked = (ctx: PoolContext, entry: Entry): boolean => answersFeedback(entry) && ctx.attaching.has(runPlace(ctx, entry).name);

/** The planner's round for a stand-off ended `reviewed` (A11-290): its decision is read, an amended plan is attached to the ticket first, and the decision is recorded on the run. */
const settleStandoffPlanner = (ctx: PoolContext, entry: Entry): Promise<void> =>
  settlePlannerOf(ctx, entry, { what: "the planner's round for a stand-off", decide: () => settlePlannerRound(ctx, entry, () => attachAmendedPlan(ctx, entry)), record: (key, decided) => recordPlannerDecision(ctx, key, decided) });

/**
 * The planner's round for a run at the board's round cap ended `reviewed` (A11-343): its decision is read, an amended plan is attached first, and the decision is recorded on the run: one more round of the worker with the Decision, or a wait on a ticket. A
 * decision that cannot be taken ends the round with the reason: the board shows it as a failure, not as a question.
 */
const settleCapPlanner = (ctx: PoolContext, entry: Entry): Promise<void> =>
  settlePlannerOf(ctx, entry, { what: "the planner's round at the round cap", decide: () => settleCapRound(ctx, entry, () => attachAmendedPlan(ctx, entry)), record: (key, decided) => recordCapDecision(ctx, key, decided) });

/**
 * Attach the amended plan a stand-off's planner wrote in its plan folder (A11-290), through the checks and the stamp a planning run's plan gets, and read the plan back so the reviewer's next brief holds the amended decisions. Null once it is attached, else
 * the words that refuse it.
 */
async function attachAmendedPlan(ctx: PoolContext, entry: Entry): Promise<string | null> {
  const key = entry.ticket.key;
  const planDir = join(ticketDir(ctx.settings, key), PLAN_DIR);
  try {
    const refused = await attachFiles(ctx, key, planDir);
    if (refused !== null) return refused.outcome.reason;
  } catch (err) {
    return `the amended plan could not be attached (${messageOf(err)})`;
  }
  await readPlanBack(ctx, entry, planDir);
  return null;
}

/** The sign-off of the worker's result when the board records a `done` that its tracker cannot complete (A11-491), in place of the completion's. */
export const NOT_COMPLETED_NOTE = "Recorded as done by the ticket board on the worker's verified outcome. This tracker cannot move a ticket to its completed state, so the ticket's state is unchanged.";

/**
 * A worker's `done` on a tracker with no `complete` (A11-491, F3 of `docs/human-waits.md`): the work is finished and verified, and nothing is left for a person to decide. The worker's reason and evidence are posted on the ticket as a comment,
 * and the run ends on the worker's own `done` once the comment is posted, so the card reads Completed in the board's record. The ticket's state is not moved and its recorded move is not cleared, since the board did not complete it. A tracker
 * with no `comment` either has nothing to post to: the run ends `done` all the same, and the log says no comment was posted. A comment that throws is the caller's, as a failed completion is. A run stopped meanwhile is left as it is. Whether the run ended `done` here.
 */
export async function recordDoneWithoutCompletion(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "done" }>): Promise<boolean> {
  const { source } = ctx;
  const key = entry.ticket.key;
  if (source.comment === undefined) log(`${key}: this tracker can neither complete a ticket nor comment on one, so the worker's done is recorded in the board's record only, and no comment was posted`);
  else await commentOnce(ctx, entry, resultComment(outcome, NOT_COMPLETED_NOTE));
  // Stopped, or stopped and started again, while the tracker was asked: the person's last word stands, and a newer run is not touched.
  if (!sameRun(ctx, entry)) return false;
  end(ctx, entry, outcome);
  return true;
}

/** Whether the result write of the run `name` is waiting out the backoff after a failure worth trying again (A11-304): no call to the tracker is made before the time it names. */
export const waitingToRetryWrite = (ctx: PoolContext, name: string): boolean => (ctx.writeRetries.get(name)?.nextAt ?? 0) > ctx.now();

/** A plan attach that failed: the error it threw, how the failure is worded for a person, where the run's files are, and what is done when the board gives the attach up. */
type AttachFailure = Readonly<{ err: unknown; failed: string; files: string; giveUp: (given: GivenUp) => void }>;

/** Why the board gave up on a plan attach: the `reason` a parked card shows, and `why` in the tracker's words, for the brief of a fresh planner (A11-492). */
type GivenUp = Readonly<{ reason: string; why: string }>;

/**
 * The single-ticket planning run `entry` of the pool `ctx`, whose plan could not be attached as `given` says, gets one fresh planning run briefed with its `why` ({@link replanOnce}, A11-492); once its ticket has used that,
 * or for a run the board may not replace, it ends for a person on its `reason`, as before.
 */
export function parkOrReplan(ctx: PoolContext, entry: Entry, given: GivenUp): void {
  if (!replanOnce(ctx, entry, given.why)) end(ctx, entry, { kind: "needs-human", reason: given.reason });
}

/** A plan the board refused, given up on with `refusal` as both the card's words and the fresh planner's. PURE. */
export const refusedFor = (refusal: string): GivenUp => ({ reason: refusal, why: refusal });

/** The board release this instance runs: its version folder's name, else the folder itself, as a run's pin names the release it started on. */
export const releaseOf = (ctx: PoolContext): string => {
  const pin = toolPinOf(ctx);
  return pin.toolVersion ?? pin.toolRoot;
};

/** How a single-ticket planning run ends when the tracker refused or failed the attach of its plan ({@link attachFailed}). */
export const ATTACH_FAILED = "the plan could not be attached";

/** How a planning run ends on a tracker that takes no plans. */
export const NO_PLANS = "this tracker takes no plans";

/** Whether the outcome file in `dir` says `planned`: the planner's own last word, which the board then ended the run over. */
export function wrotePlanned(dir: string): boolean {
  const path = join(dir, OUTCOME_FILE);
  return existsSync(path) && parseOutcome(readFileSync(path, "utf8")).kind === "planned";
}

/**
 * How a batch member whose plan was not attached is handed back: the `outcome` its card ends on, and `replan` when the board gives its ticket a fresh planning run of its own first, briefed with that outcome's reason (A11-492):
 * a member that wrote nothing, left a folder or file that is not plain, or whose plan the board or the tracker refused. A question, a stated conflict with a person's decision and a tracker that takes no plans are a person's.
 */
type HandBack = Readonly<{ outcome: HandedBackOutcome; replan?: true }>;

/** The outcome a planning run's ticket is handed back to a person on. */
type HandedBackOutcome = Extract<Outcome, { kind: "needs-human" }>;

/**
 * Attach each plan a batch's run left to its own ticket, and queue that ticket again to be worked. A ticket the run asked a question about is handed back to a person and parked (A11-171): the run keeps its workspace and
 * pane, which the person answers it in, and the tickets that were planned leave the batch. A ticket it wrote nothing for, or whose plan was refused, gets one fresh planning run of its own first (A11-492), and is handed back
 * only once its ticket has used that. The workspace is closed only when no ticket was handed back. The batch's order is recorded in the tracker first, so no ticket of the batch starts before its blockers are there to be
 * read. A person's answer settles the tickets still in the batch the same way, when the run writes `planned` again.
 */
export async function attachBatch(ctx: PoolContext, entry: Entry): Promise<void> {
  const { attaching, now } = ctx;
  const { name, dir } = runPlace(ctx, entry);
  if (attaching.has(name) || waitingToRetry(ctx, name)) return;
  attaching.add(name);
  const members = runMembers(ctx, entry);
  const planDir = join(dir, PLAN_DIR);
  const handedBack = new Map<string, HandBack>();
  const attached = new Set<string>();
  try {
    if (await sendBackIfAsked({ ctx, entry, members, planDir })) return;
    for (const { ticket: { key } } of members) {
      await planOne({ ctx, key, planDir, attached, handedBack });
    }
    const order = await recordOrder(ctx, planDir, members.map(({ ticket }) => ticket.key));
    // A repository of the organisation that this machine has not cloned is cloned now (A11-355). One that is no clone of this machine and not the organisation's is never stored: the ticket is planned with none and handed to a person, saying why.
    const { refused: misplaced, placed } = await placeUncloned(ctx, order);
    // Stopped, or stopped and started again, while its plans were attached: the person's last word stands, and a newer run is not touched.
    const still = members.filter((member) => sameRun(ctx, member));
    if (still.length === 0) return;
    const fresh = freshPlanners(ctx, { still, planDir, replans: (key) => handedBack.get(key)?.replan === true });
    // A run that asked a person something stays open for the answer: its agent was told a person may answer it there. A ticket given a fresh planner asks nobody.
    const parks = entry.workspace !== undefined && still.some(({ ticket: { key } }) => handedBack.has(key) && !fresh.has(key));
    if (entry.workspace && !parks) closeWorkspaceLater(ctx, entry.workspace);
    forgetRun(ctx, name);
    const id = entry.workspace === undefined ? undefined : ctx.claudeSessions.get(entry.workspace);
    // The run's tokens are split across every ticket it planned or asked about, so the shares add up to what it spent (A11-430).
    const ends = roundEndsAt(ctx, entry, members, (key) => (fresh.has(key) ? "replaced" : handedBack.get(key)?.outcome.kind ?? (misplaced.has(key) ? "needs-human" : "planned")));
    updateEach(ctx, still, (queue, key) => {
      const handBack = handedBack.get(key);
      const refused = misplaced.get(key);
      const reported = reportedUnread(queue, ends, key, now());
      if (handBack !== undefined) return handBackMember(reported, key, { outcome: handBack.outcome, fresh: fresh.get(key), parks, at: now(), record: memberRecord(id, ends, key) });
      if (refused !== undefined) return finish(batchPlanDone(reported, key, null, [], now()), key, { kind: "needs-human", reason: refused }, now(), recordedRound(ends, key));
      const place = order.get(key);
      return batchPlanDone(reported, key, placed.get(key) ?? place?.repo ?? null, mergeWaits(place), now());
    });
    appendOutcomes(ctx, new Map([...ends].filter(([key]) => still.some((member) => member.ticket.key === key))));
    // Only a ticket queued again is a start to decide: the ones handed to a person wait for them.
    if (still.some(({ ticket: { key } }) => (!handedBack.has(key) && !misplaced.has(key)) || fresh.has(key))) ctx.wake.run();
  } catch (err) {
    batchAttachFailed(ctx, entry, { err, members, handedBack, attached });
  } finally {
    attaching.delete(name);
  }
}

/** Whether the plan attach of the run `name` is waiting out the backoff after a failure worth trying again (A11-216): no call to the tracker is made before the time it names. */
export const waitingToRetry = (ctx: PoolContext, name: string): boolean => (ctx.attachRetries.get(name)?.nextAt ?? 0) > ctx.now();

async function sendBackIfAsked({ ctx, entry, members, planDir }: Readonly<{ ctx: PoolContext; entry: Entry; members: readonly Entry[]; planDir: string }>): Promise<boolean> {
  // A member whose plan the board refuses for a reason the planner can fix sends the whole run back before any member is attached, so the planner's next `planned` does not attach a plan twice (A11-288, A11-484).
  const back = canSendBack(entry) ? toSendBack(ctx, entry, members.flatMap((member) => formatRefusalIn(ctx, member, join(planDir, member.ticket.key)) ?? [])) : [];
  // Awaited inside the `attaching` hold, as in `attachPlan`. A send herdr refused that ends the run goes on to the attach below, which hands each refused member to a person as before.
  return back.length > 0 && ((await sendBack(ctx, entry, back)) === null || !endsWhenUnsent(back));
}

async function planOne({ ctx, key, planDir, attached, handedBack }: { ctx: PoolContext; key: string; planDir: string; attached: Set<string>; handedBack: Map<string, HandBack>; }): Promise<void> {
  const handBack = await planOneOfBatch(ctx, key, join(planDir, key));
  if (handBack === null) attached.add(key);
  else handedBack.set(key, handBack);
}

/** What a batch's attach that threw `err` leaves: the run's `members`, and those `handedBack` or `attached` in the pass that threw. */
type BatchFailure = Readonly<{ err: unknown; members: readonly Entry[]; handedBack: ReadonlyMap<string, HandBack>; attached: ReadonlySet<string> }>;

/**
 * The attach of the batch run `entry` of the pool `ctx` threw as `failure` says: tried again later, as {@link attachFailed} decides, or given up ({@link giveUpBatch}). A member that is a person's gets no fresh planner: one
 * handed back for a person's reason in the pass that threw, such as its question, and one the pass never reached whose folder holds a question or a plan that states a conflict with a person's decision. A run stopped
 * meanwhile is left as it is.
 */
function batchAttachFailed(ctx: PoolContext, entry: Entry, failure: BatchFailure): void {
  const still = failure.members.filter((member) => sameRun(ctx, member));
  if (still.length === 0) return;
  const planDir = join(runPlace(ctx, entry).dir, PLAN_DIR);
  const unread = (member: Entry): boolean => !failure.handedBack.has(member.ticket.key) && !failure.attached.has(member.ticket.key);
  const people = new Set(still.filter((member) => unread(member) && asksPerson(ctx, member, join(planDir, member.ticket.key))).map(({ ticket }) => ticket.key));
  const ofPerson = (key: string): boolean => people.has(key) || (failure.handedBack.has(key) && failure.handedBack.get(key)?.replan !== true);
  const giveUp = (given: GivenUp): void => giveUpBatch(ctx, entry, { still, attached: failure.attached, ofPerson, given });
  attachFailed(ctx, still[0], { err: failure.err, failed: "the plans could not be attached", files: `their files are in ${join(runPlace(ctx, entry).dir, PLAN_DIR)}`, giveUp });
}

/**
 * A plan attach of the run `entry` is in threw `err`. A refusal (a 4xx, a validation error, anything {@link isTransient} does not call a network or server failure) gives the attach up at once, naming it.
 * A network or 5xx failure is tried again by the board, from the files still on disk and without waking the planner: the wait before the next try (A11-216) and the retry number are put on the
 * card of every ticket in the run, and the run stays running. The {@link ATTACH_TRIES}th failure gives it up. A run stopped meanwhile is left as it is. `giveUp` is told why when the attach is given up: it queues a fresh
 * planner or ends the run for a person (A11-492).
 */
export function attachFailed(ctx: PoolContext, entry: Entry, { err, failed, files, giveUp }: AttachFailure): void {
  if (!sameRun(ctx, entry)) return;
  const { attachRetries, now } = ctx;
  const { name } = runPlace(ctx, entry);
  const failures = (attachRetries.get(name)?.failures ?? 0) + 1;
  if (!isTransient(err)) return giveUp({ reason: `${failed} (${messageOf(err)}): ${files}`, why: `the tracker refused to attach the plan (${messageOf(err)})` });
  if (failures >= ATTACH_TRIES) return giveUp({ reason: `${failed} after ${ATTACH_TRIES} tries (${messageOf(err)}): ${files}`, why: `the tracker failed to attach the plan ${ATTACH_TRIES} times (${messageOf(err)})` });
  const wait = ATTACH_WAITS_MS[failures - 1];
  const at = now();
  attachRetries.set(name, { failures, nextAt: at + wait });
  updateEach(ctx, runMembers(ctx, entry), (queue, member) => noteWorking(queue, member, `attaching the plan (retry ${failures})`, at, at));
  log(`${entry.batch ?? entry.ticket.key}'s plan could not be attached (${messageOf(err)}): trying again in ${wait / MS_PER_SECOND} seconds, retry ${failures} of ${ATTACH_TRIES - 1}`);
}

/**
 * Whether batch member `member`'s folder `dir`, read by the pool `ctx`, is a person's: it holds a question, or a plan that states a conflict with a person's decision (A11-492). A folder the board cannot read says
 * neither: its member gets a fresh planner, whose brief names the failure.
 */
function asksPerson(ctx: PoolContext, member: Entry, dir: string): boolean {
  try {
    return holdsPersonsWord(ctx, member, dir);
  } catch {
    return false;
  }
}

/** {@link asksPerson}, throwing what reading the folder `dir` of `member` throws in the pool `ctx`. */
function holdsPersonsWord(ctx: PoolContext, member: Entry, dir: string): boolean {
  if (existsSync(join(dir, QUESTION_FILE))) return true;
  if (!holdsPlan(dir)) return false;
  const { key } = member.ticket;
  const found = planFiles(dir, checksFor(runPlace(ctx, member).dir, key, member.findingsGiven, member.briefedAgainst, member.ticket, closedWorkOf(ticketDir(ctx.settings, key))));
  return "refusal" in found && found.contradicts === true;
}

/** Which batch members get a fresh planning run: those of `still` that `replans` names, whose folders are under `planDir`. */
type FreshChoice = Readonly<{ still: readonly Entry[]; planDir: string; replans: (key: string) => boolean }>;

/**
 * How a batch member is handed back: on its `outcome`, at `at`, with the run's `record`, parked when the run `parks`; with `fresh`, the copies of its plan, it is queued again at once as a fresh planning run of its own,
 * briefed with the outcome's reason and keeping the round's record, with no hand-back logged (A11-492).
 */
type MemberHandBack = Readonly<{ outcome: HandedBackOutcome; fresh?: readonly string[]; parks: boolean; at: number; record: Parameters<typeof finish>[4] }>;

/** What a batch's given-up attach settles: the members `still` in the run, those `attached` in the pass that failed, which of them were handed back for a person's reason (`ofPerson`), and why it was `given` up. */
type BatchGivenUp = Readonly<{ still: readonly Entry[]; attached: ReadonlySet<string>; ofPerson: (key: string) => boolean; given: GivenUp }>;

/**
 * The attach of the batch run `entry` of the pool `ctx` was given up as `givenUp` says (A11-492): each member not attached in the pass that failed gets one fresh planning run of its own, briefed with why, unless its ticket
 * has used that or it is a person's; the rest are handed to a person, as the whole batch was before. A member attached in that pass is handed back too: the batch's order was never recorded, so it may not start.
 */
function giveUpBatch(ctx: PoolContext, entry: Entry, givenUp: BatchGivenUp): void {
  const { still, attached, ofPerson, given } = givenUp;
  const fresh = freshPlanners(ctx, { still, planDir: join(runPlace(ctx, entry).dir, PLAN_DIR), replans: (key) => !attached.has(key) && !ofPerson(key) });
  if (fresh.size === 0) return end(ctx, entry, { kind: "needs-human", reason: given.reason });
  const parks = entry.workspace !== undefined && still.some(({ ticket: { key } }) => !fresh.has(key));
  if (entry.workspace && !parks) closeWorkspaceLater(ctx, entry.workspace);
  settleGivenUp(ctx, entry, { ...givenUp, fresh, parks });
}

/** The fresh planning runs the pool `ctx` gives the members `choice` names (A11-492), each that has its fresh planner left: the copies of its plan, from its own folder, by its ticket's key. */
function freshPlanners(ctx: PoolContext, choice: FreshChoice): Map<string, string[]> {
  const fresh = new Map<string, string[]>();
  const chosen = (member: Entry): boolean => choice.replans(member.ticket.key) && freshPlannerLeft(entryOf(ctx, member.ticket.key) ?? member);
  for (const member of choice.still.filter(chosen)) {
    fresh.set(member.ticket.key, copyRefusedPlan(ctx, member.ticket.key, join(choice.planDir, member.ticket.key)));
    log(`${member.ticket.key}: its batch's planning run left no plan the board could attach, so a fresh planning run of its own is queued, once, instead of parking it for a person`);
  }
  return fresh;
}

/** The members of a batch whose attach was given up, settled as {@link giveUpBatch} decided: `fresh` are the members given a fresh planner, and the run `parks` when any member is left to a person. */
type GivenUpSettling = BatchGivenUp & Readonly<{ fresh: ReadonlyMap<string, readonly string[]>; parks: boolean }>;

/** Record in the pool `ctx` how each member of the batch run `entry` ends, as `settling` says, with the round each ends, and ask for a pass: a member given a fresh planner is a start to decide. */
function settleGivenUp(ctx: PoolContext, entry: Entry, settling: GivenUpSettling): void {
  const id = entry.workspace === undefined ? undefined : ctx.claudeSessions.get(entry.workspace);
  const ends = roundEndsAt(ctx, entry, settling.still, (key) => (settling.fresh.has(key) ? "replaced" : "needs-human"));
  forgetRun(ctx, runPlace(ctx, entry).name);
  const at = ctx.now();
  updateEach(ctx, settling.still, (queue, key) => givenUpMember(reportedUnread(queue, ends, key, at), key, { ...settling, at, record: memberRecord(id, ends, key) }));
  appendOutcomes(ctx, ends);
  ctx.wake.run();
}

/** What a batch member handed back records of the run's round: the run's Claude session `id`, when herdr reported one, and its share of the round's `ends` for ticket `key`. PURE. */
const memberRecord = (id: string | undefined, ends: ReadonlyMap<string, RoundEnd>, key: string): MemberHandBack["record"] => ({ ...(id === undefined ? {} : { session: id }), ...recordedRound(ends, key) });

/** How one batch member ends once its batch's attach was given up, at `at` and with the run's `record` for it. */
type GivenUpMember = GivenUpSettling & Readonly<{ at: number; record: MemberHandBack["record"] }>;

/** `queue` with batch member `key` settled as `member` says: handed back, with a fresh planner when it has one ({@link giveUpBatch}). PURE. */
function givenUpMember(queue: Queue, key: string, member: GivenUpMember): Queue {
  const { given, fresh, parks, at, record } = member;
  const outcome: HandedBackOutcome = { kind: "needs-human", reason: fresh.has(key) ? given.why : given.reason };
  return handBackMember(queue, key, { outcome, fresh: fresh.get(key), parks, at, record });
}

/** `queue` with batch member `key` handed back as `handBack` says. PURE. */
function handBackMember(queue: Queue, key: string, handBack: MemberHandBack): Queue {
  const { outcome, fresh, parks, at, record } = handBack;
  if (fresh === undefined) return (parks ? park : finish)(queue, key, outcome, at, record);
  return requeueFreshPlanner(replace(queue, key, (each) => (record?.outcomeRun === undefined ? each : { ...each, outcomeRun: record.outcomeRun })), key, { copies: fresh, refusal: outcome.reason, at });
}

/** What the board did with the repositories a batch's planner named that this machine holds no clone of (A11-355): the tickets it gave none, with why, and the key the host file holds the clone of each other under. */
type Placing = Readonly<{ refused: ReadonlyMap<string, string>; placed: ReadonlyMap<string, string> }>;

/**
 * The repositories of `order` that are no clone of this machine, cloned when they are the organisation's (`cloneOnDemand`) and so no longer unknown: the plan keeps the repository, under the key the host file holds the clone by (a repository
 * the host holds under another name, such as `main-app` for `web`, is stored under that). A repository that is not the organisation's, or that could not be cloned, is refused by `unknownRepos` and `cloneRefusal`.
 */
async function placeUncloned(ctx: PoolContext, order: Order): Promise<Placing> {
  const unknown = unknownRepos(order, Object.keys(ctx.settings.clones));
  const organisation = unknown.size === 0 ? null : await organisationOf(ctx);
  if (organisation === null || "unreadable" in organisation) return { refused: unknown, placed: new Map() };
  const refused = new Map(unknown);
  const placed = new Map<string, string>();
  for (const key of unknown.keys()) {
    const named = namedIn(order.get(key)?.repo ?? "", organisation.repositories, ctx.settings.clones, ctx.codeHost);
    if (named === null) continue;
    refused.delete(key);
    try {
      placed.set(key, await cloneOnDemand(ctx, named));
    } catch (err) {
      refused.set(key, cloneRefusal(key, named.fullName, messageOf(err).split("\n")[0]));
    }
  }
  return { refused, placed };
}

/** Whether a refused plan can go back to its planner: the run is still running. A finished run whose unreadable outcome was corrected to `planned` (`rereadUnreadable`) has no planner to prompt, so its refusal ends it as before. */
export const canSendBack = (entry: Entry): boolean => entry.phase === "running";

/**
 * The refusal of batch member `member`'s plan in its plan folder `dir` that its planner can fix (A11-288, A11-484), or null when the folder holds a question, nothing, a plan the board takes, or one refused for a
 * reason that is not the planner's. Only a folder {@link planOneOfBatch} would hand to {@link attachFiles} is read.
 */
function formatRefusalIn(ctx: PoolContext, member: Entry, dir: string): FormatRefusal | null {
  if (!holdsPlan(dir)) return null;
  const { key } = member.ticket;
  const found = planFiles(dir, checksFor(runPlace(ctx, member).dir, key, member.findingsGiven, member.briefedAgainst, member.ticket, closedWorkOf(ticketDir(ctx.settings, key))));
  return "refusal" in found ? sentBackRefusal(member, found) : null;
}

/** Whether a batch member's folder `dir` holds plan files and no question: what {@link planOneOfBatch} hands to {@link attachFiles}. */
const holdsPlan = (dir: string): boolean => existsSync(dir) && lstatSync(dir).isDirectory() && !existsSync(join(dir, QUESTION_FILE)) && readdirSync(dir).length > 0;

/**
 * Attach one batch ticket's plan from its folder, `dir`. Null once it is attached, or else how the ticket is handed back. The
 * unattended run made the folder and everything in it, so a link is never followed: it could point the board at a secret, which the board
 * would then upload or show.
 */
async function planOneOfBatch(ctx: PoolContext, key: string, dir: string): Promise<HandBack | null> {
  const nothing = replanThen(`the planning run wrote nothing for ${key}: no plan and no ${QUESTION_FILE} in ${dir}`);
  if (!existsSync(dir)) return nothing;
  if (!lstatSync(dir).isDirectory()) return replanThen(`the planner left ${dir}, which is not a plain folder`);
  const question = join(dir, QUESTION_FILE);
  if (existsSync(question)) {
    if (!lstatSync(question).isFile()) return replanThen(`the planner left ${question}, which is not a plain file`);
    // The question names the item of the escalation list it is for, and the card says which; one that names none got past the stop hook's bound and is marked, so it is seen and counted (A11-257).
    const asked = readFileSync(question, "utf8");
    const item = escalationItem(questionEscalation(asked));
    return { outcome: { kind: "needs-human", reason: escalationReason(item?.id, `the planner needs a person: ${questionText(asked).slice(0, QUESTION_CHARS)}`), ...(item === undefined ? {} : { escalation: item.id }) } };
  }
  return readdirSync(dir).length === 0 ? nothing : attachFiles(ctx, key, dir);
}

/**
 * Attach the plan files in `dir` to the ticket `key`. Null once they are attached, or else how the ticket is handed back. A network or server failure is thrown on, for the batch to try again as a
 * whole ({@link attachFailed}); any other failure hands this one ticket back.
 */
async function attachFiles(ctx: PoolContext, key: string, dir: string): Promise<HandBack | null> {
  const { source } = ctx;
  const member = entryOf(ctx, key);
  const read = member === undefined ? undefined : planReadOf(member);
  const found = planFiles(dir, member === undefined ? {} : checksFor(runPlace(ctx, member).dir, key, member.findingsGiven, read, member.ticket, closedWorkOf(ticketDir(ctx.settings, key))));
  if ("refusal" in found) return found.contradicts === true ? { outcome: contradictsOutcome(found.refusal) } : replanThen(found.refusal);
  if (source.attachPlan === undefined) return { outcome: { kind: "needs-human", reason: `${NO_PLANS}: attach the files in ${dir} by hand` } };
  try {
    const recorded = await attachMoved(ctx, found.files, { key, moves: found.moves, briefed: read });
    if (recorded !== null) update(ctx, recorded);
    return null;
  } catch (err) {
    if (isTransient(err)) throw err;
    return replanThen(`${ATTACH_FAILED} (${messageOf(err)}): its files are in ${dir}`);
  }
}

/** How a planning run ends whose plan states a conflict with a person's decision (`refusal`, A11-492): naming the `contradicts` item of the escalation list, so the card says which item it waits on. PURE. */
export const contradictsOutcome = (refusal: string): HandedBackOutcome => ({ kind: "needs-human", reason: escalationReason("contradicts", refusal), escalation: "contradicts" });

/** A batch member handed back with `reason`, after one fresh planning run of its own (A11-492). PURE. */
const replanThen = (reason: string): HandBack => ({ outcome: { kind: "needs-human", reason }, replan: true });

/**
 * Read a batch's order from its plan folder and record it in the tracker: each of `keys`, the tickets settled now, blocked by the tickets of the batch it waits on. The order
 * names every ticket the batch was planned with, so it is read against those folders as well as `keys`: a run answered by a person settles only the tickets still in
 * the batch, and the tickets planned before it are not given their relations again (A11-171). An order that fails its checks records nothing and is logged, and so is a
 * relation the tracker refuses: the plans stand without them. Returns the order, empty when there is none to use.
 */
async function recordOrder(ctx: PoolContext, planDir: string, keys: readonly string[]): Promise<Order> {
  const { source } = ctx;
  const path = join(planDir, ORDER_FILE);
  if (!existsSync(path) || !lstatSync(path).isFile()) {
    log(`the planning run of ${keys.join(", ")} wrote no ${ORDER_FILE} as a plain file, so their order was not recorded`);
    return new Map();
  }
  const read = parseOrder(readFileSync(path, "utf8"), [...new Set([...keys, ...plannedTickets(ctx, planDir)])]);
  if ("refusal" in read) {
    log(`${path} was not used, so no order was recorded: ${read.refusal}`);
    return new Map();
  }
  const add = source.addBlockers?.bind(source);
  for (const [key, { after }] of read.order) {
    if (add === undefined || after.length === 0 || !keys.includes(key)) continue;
    await recordBlocking(add, key, after);
  }
  return read.order;
}

/** Record the tickets `after` as blocking `key` with `add`, the tracker's own call: a refusal is logged, and the plans stand without the relation. */
async function recordBlocking(add: (key: string, after: readonly string[]) => Promise<unknown>, key: string, after: readonly string[]): Promise<void> {
  const recorded = await attemptAsync(() => add(key, after));
  if (!recorded.ok) log(`${after.join(", ")} could not be recorded as blocking ${key}: ${messageOf(recorded.error)}`);
}
