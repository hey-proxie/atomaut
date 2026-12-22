// @ts-check
// module: ending a run -- how it ended and what that does to its ticket, its plan, its proposed edit, and its ticket's state

import {
  type Entry, type Outcome, type ProposedEdit, type WrittenOutcome,
} from "./queue/queue-entries-and-outcomes.ts";
import { join } from "node:path";
import { isPlanning, log, messageOf, runPlace, sameRun, update } from "./pool-state.ts";
import { PLAN_DIR } from "./worker-files.ts";
import { existsSync, readdirSync } from "node:fs";
import { closedWorkOf } from "./closed-work-account.ts";
import { pastSendBacks, sendBack, toSendBack } from "./pool-plan-send-back.ts";
import { recordPullStates } from "./queue/queue-transitions.ts";
import { escalationItem } from "./escalation.ts";
import { mayAnswer } from "./auto-answer.ts";
import { answerBeforeParking } from "./pool-auto-answer.ts";
import { type Ticket } from "./source.ts";
import { ticketDir } from "./ticket-paths.ts";
import { type PoolContext } from "./pool-context.ts";
import {
  end, noteStillWorking, recordWrittenStep, roundEndsAt, settleCheckoutLost, settleCyclePlanner,
  settleFailed, settleReviewDone,
} from "./pool-settle-m1.ts";
import {
  attachTaken, checksFor, completeInTracker, doneRefusal, endsWhenUnsent, handBackOfEdit,
  handedBackForWrite, planDirOf, planFiles, refuseOnce, resettle, resultWriteFailed,
  sentBackRefusal, settleWrongRepo,
} from "./pool-settle-m2.ts";
import type { Refused } from "./pool-settle-m2.ts";
import { ATTACH_FAILED, NO_PLANS, attachBatch, attachFailed, canSendBack, contradictsOutcome, parkOrReplan, recordDoneWithoutCompletion, refusedFor, releaseOf, settleReviewed, waitingToRetry, waitingToRetryWrite, wrotePlanned } from "./pool-settle-m3.ts";
export { NOT_COMPLETED_NOTE, isRoundBeingChecked } from "./pool-settle-m3.ts";
export { recordReplacedRound, restoreStranded } from "./pool-settle-m2.ts";
export { blockedPullsOf, close, end, headCommitsOf, pullFilesOf, pullHeadsOf, recordWrittenStep, restoreWorkingState } from "./pool-settle-m1.ts";

export { reviewAtHead } from "./pr-state-machine.ts";

/**
 * A run wrote its outcome: `working` is recorded as its note and the run carries on, a planning run's plan is attached, a `done` completes its ticket,
 * a proposed edit is recorded with the ticket's text, and any other outcome ends the run. An outcome the board cannot end the run on goes back to its worker once ({@link refuseOnce}, A11-489): a kind it refused as it
 * read the file is routed there before the answerer, since the board's refusal is no question of the worker's.
 */
export function settle(ctx: PoolContext, entry: Entry, outcome: WrittenOutcome): void {
  recordWrittenStep(ctx, entry);
  if (outcome.kind === "working") return noteStillWorking(ctx, entry, outcome);
  if (outcome.kind === "needs-human" && outcome.refused !== undefined) return refuseOnce(ctx, entry, { refusal: outcome.refused });
  if (outcome.kind === "reviewed") return settleReviewed(ctx, entry);
  if (settleCycleOrEdit(ctx, entry, outcome)) return;
  if (settleCheckoutLost(ctx, entry, outcome)) return;
  settleEndRungs(ctx, entry, outcome);
}

/**
 * Sends the run `entry` on the pool `ctx` back to its planner for an `outcome` that names a wait cycle or a baseless edit, and says whether the run ended here.
 */
function settleCycleOrEdit(ctx: PoolContext, entry: Entry, outcome: Outcome): boolean {
  // The planner's round for a wait cycle puts back the run it replaced, with the blocker relation it broke, rather than attaching a plan (A11-497).
  if (outcome.kind === "planned" && entry.cycleRound !== undefined) { settleCyclePlanner(ctx, entry); return true; }
  // An edit is recorded with the ticket's text before the run ends, so a proposal without that text is read first; with it, the run settles.
  if ("edit" in outcome && outcome.edit !== undefined && outcome.edit.base === undefined) { void proposeEdit(ctx, entry, outcome, outcome.edit).catch(settleFailed(entry)); return true; }
  return false;
}

/**
 * Ends the run `entry` on the pool `ctx` for an `outcome` no earlier rung took: done, wrong-repo, a question to answer, an end, a refusal, or the planning run's attach.
 */
function settleEndRungs(ctx: PoolContext, entry: Entry, outcome: Outcome): void {
  if (outcome.kind === "done") return void completeDone(ctx, entry, outcome).catch(settleFailed(entry));
  if (outcome.kind === "wrong-repo") return settleWrongRepo(ctx, entry, outcome);
  // A question already written down is answered before the run is parked for a person (A11-438); with the switch off, or a question it may not take, the run ends as it always has.
  if (mayAnswer(ctx.settings.autoAnswer, entry, outcome)) return void answerBeforeParking(ctx, entry, outcome, (current) => end(ctx, current, outcome)).catch(settleFailed(entry));
  if (outcome.kind !== "planned") return end(ctx, entry, outcome);
  if (!isPlanning(ctx, entry)) return refuseOnce(ctx, entry, { refusal: "the worker wrote a planned outcome, but its run was not a planning run" });
  // Nothing waits on the attach, so its own failure is caught here rather than left to stop the board.
  const attach = entry.batch === undefined ? attachPlan(ctx, entry) : attachBatch(ctx, entry);
  attach.catch((err) => log(`${entry.batch ?? entry.ticket.key}'s plan: ${messageOf(err)}`));
}

/**
 * The board's completion of a worker's `done` (A11-91): the ticket moves to its team's completed state and the reason and evidence are posted on it,
 * through the tracker's own `complete`. The ticket's record of its move is cleared once it is complete, so nothing puts it back. A refusal, by the
 * board's rules or by the tracker, ends the run for a person, and the ticket is left where it is. A write that fails on the network or on the tracker's side is tried again on later ticks, and the
 * run's outcome stays as the worker wrote it ({@link resultWriteFailed}, A11-304). A review round's `done` is judged by its pull requests first (A11-173). A tracker with no `complete` gets the result as a comment, and the run ends
 * `done` in the board's record ({@link recordDoneWithoutCompletion}, A11-491).
 */
async function completeDone(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "done" }>): Promise<void> {
  const { attaching, source } = ctx;
  const key = entry.ticket.key;
  const { name } = runPlace(ctx, entry);
  const refusal = doneRefusal(ctx, entry);
  if (refusal !== null) return refuseOnce(ctx, entry, { refusal: `${refusal}: ${outcome.reason}` });
  if (attaching.has(name) || waitingToRetryWrite(ctx, name)) return;
  attaching.add(name);
  try {
    const mergedStates = entry.review === undefined ? {} : await settleReviewDone(ctx, entry, outcome);
    if (mergedStates === null) return;
    const endedDone = source.complete === undefined ? await recordDoneWithoutCompletion(ctx, entry, outcome) : await completeInTracker(ctx, entry, outcome);
    if (!endedDone) return;
    // Recorded once the run is finished, which is when the card reads them: it says what completed the ticket without waiting for the next refresh.
    if (Object.keys(mergedStates).length > 0) update(ctx, (queue) => recordPullStates(queue, new Map([[key, mergedStates]]), ctx.now()));
  } catch (err) {
    const failed = source.complete === undefined ? `the result of ${key} could not be posted on it` : `${key} could not be completed`;
    resultWriteFailed(ctx, entry, { err, reasonFor: (error) => `${failed} (${error}): ${outcome.reason}`, handBack: handedBackForWrite });
  } finally {
    attaching.delete(name);
  }
}

/**
 * Record a worker's proposed edit to its ticket's text with the text the tracker holds now, which Apply checks the ticket still holds (A11-91), then
 * record the outcome it came with. The ticket is not changed. A planning or review run proposes none, and one whose ticket cannot be read is handed
 * to a person.
 */
async function proposeEdit(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "checked" | "done" | "needs-human" }>, edit: ProposedEdit): Promise<void> {
  const { attaching, source } = ctx;
  const key = entry.ticket.key;
  const { name } = runPlace(ctx, entry);
  if (isPlanning(ctx, entry) || entry.review !== undefined) {
    return refuseOnce(ctx, entry, { refusal: `${outcome.reason} (the worker proposed an edit to ${key}'s text from a ${isPlanning(ctx, entry) ? "planning" : "review"} run, which the board does not take)`, edit: true });
  }
  if (attaching.has(name) || waitingToRetryWrite(ctx, name)) return;
  attaching.add(name);
  let base: Ticket | null = null;
  let failure: { err: unknown } | null = null;
  try {
    base = await source.read(key);
  } catch (err) {
    failure = { err };
  } finally {
    attaching.delete(name);
  }
  if (!sameRun(ctx, entry)) return;
  const unrecorded = (error: string) => `${outcome.reason} (the worker's proposed edit to ${key}'s text could not be recorded: ${error})`;
  if (base === null && failure !== null) return resultWriteFailed(ctx, entry, { err: failure.err, reasonFor: unrecorded, handBack: handBackOfEdit(outcome) });
  if (base === null) return refuseOnce(ctx, entry, { refusal: unrecorded(`the tracker has no ticket ${key}`), edit: true });
  // The guard is released above, and nothing awaits between here and settle's own checks: the completion or end it starts takes `attaching` itself,
  // before its first await, so a tick that sees this outcome again meanwhile finds the run already held.
  settle(ctx, entry, { ...outcome, edit: { ...edit, base: { title: base.title, description: base.description } } });
}

/**
 * Attach a planning run's files to its ticket, close its workspace, and queue the ticket again to be worked. A plan that cannot be attached ends
 * the run for a person, with its files kept in the ticket's `plan` folder, unless the failure was the network's or the tracker's own (a 5xx): then the board tries again later ({@link attachFailed}).
 */
async function attachPlan(ctx: PoolContext, entry: Entry): Promise<void> {
  const { attaching, settings, source } = ctx;
  const key = entry.ticket.key;
  const { name } = runPlace(ctx, entry);
  if (attaching.has(name) || waitingToRetry(ctx, name)) return;
  attaching.add(name);
  const planDir = join(ticketDir(settings, key), PLAN_DIR);
  try {
    // Not through `attachFiles`: its extra step would queue the ticket again only after this pass has filled its slots.
    const found = planFiles(planDir, checksFor(runPlace(ctx, entry).dir, key, entry.findingsGiven, entry.briefedAgainst, entry.ticket, closedWorkOf(ticketDir(settings, key))));
    // `await`, not a bare return: the run stays in `attaching` until the send-back's herdr prompt is answered, so no pass settles the same `planned` meanwhile (A11-433).
    if ("refusal" in found) return await settleRefusedPlan(ctx, entry, found);
    if (source.attachPlan === undefined) return end(ctx, entry, { kind: "needs-human", reason: `${NO_PLANS}: attach the files in ${planDir} by hand` });
    // Stopped, or stopped and started again, while its plan was attached: the person's last word stands, and a newer run is not touched.
    // The planning run is a run of its own: its record is written as it ends, and the ticket is queued again without it, to be worked by a fresh worker.
    await attachTaken(ctx, entry, found, { current: () => sameRun(ctx, entry), ends: () => roundEndsAt(ctx, entry, [entry], () => "planned") });
  } catch (err) {
    attachFailed(ctx, entry, { err, failed: ATTACH_FAILED, files: `its files are in ${planDir}`, giveUp: (given) => parkOrReplan(ctx, entry, given) });
  } finally {
    attaching.delete(name);
  }
}

/**
 * Settle the refused plan of the single-ticket planning run `entry`: a refusal its planner can fix goes back to the planner's pane while the run is running and has send-backs left (A11-288, A11-484); any other
 * refusal, one past the cap, or one whose planner could not be prompted, gets one fresh planning run briefed with it, and the second time ends the run for a person as before, saying when the cap or the prompt was why
 * (A11-492). A plan that states a conflict with a person's decision ends naming the `contradicts` item of the escalation list: only the person can change their decision.
 */
async function settleRefusedPlan(ctx: PoolContext, entry: Entry, found: Refused): Promise<void> {
  if (found.contradicts === true) return end(ctx, entry, contradictsOutcome(found.refusal));
  const own = canSendBack(entry) ? sentBackRefusal(entry, found) : null;
  const back = own === null ? [] : toSendBack(ctx, entry, [own]);
  if (back.length === 0) return parkOrReplan(ctx, entry, refusedFor(own === null ? found.refusal : pastSendBacks(found.refusal)));
  const unsent = await sendBack(ctx, entry, back);
  if (unsent === null || !endsWhenUnsent(back) || !sameRun(ctx, entry)) return;
  parkOrReplan(ctx, entry, refusedFor(`${found.refusal} (it could not be sent back to its planner: ${unsent})`));
}

/**
 * A PLAN REFUSAL PARKED BEFORE THE BOARD COULD ROUTE IT IS SETTLED AGAIN (A11-487). {@link settleRefusedPlan} decides once, as the plan is settled, so a card it parked on older code (A11-473's, before A11-484 sent a fixable
 * refusal back to the planner) waited on a person for ever, naming no item of the escalation list. Each pass reads the finished single-ticket planning runs whose `needs-human` names no item, whose outcome file still says the
 * planner wrote `planned` (so the board, not the planner, ended the run) and whose plan folder still holds files, and checks the plan again with this release's checks, once per release ({@link releaseOf}): a plan the board
 * now takes is attached and the ticket queued to be worked; one refused for a reason the planner can fix, with send-backs left, queues a fresh planning run with the refusal in its brief ({@link replanRefused}); any other stays as
 * it is. Returns null when no card is due, so a quiet pass takes no turn of the event loop (A11-282).
 */
export function resettleRefusedPlans(ctx: PoolContext): Promise<void> | null {
  const release = releaseOf(ctx);
  const due = ctx.store.get().entries.filter((entry) => entry.resettledOn !== release && isParkedRefusal(ctx, entry, release));
  if (due.length === 0) return null;
  return Promise.all(due.map((entry) => resettle(ctx, entry, release).catch(settleFailed(entry)))).then(() => undefined);
}

/** Whether `entry` is a finished planning run of one ticket, neither a batch's nor a talk session a person holds. */
const isSingleFinishedPlanning = (ctx: PoolContext, entry: Entry): boolean => entry.phase === "finished" && entry.batch === undefined && entry.talk !== true && isPlanning(ctx, entry);

/** The words of the two ends of a planning run that are not a refusal of its plan: the tracker refused or failed the attach ({@link attachFailed}), or takes no plans. Neither is checked again. */
const NOT_A_REFUSAL = [ATTACH_FAILED, NO_PLANS];

/**
 * Whether `entry` is a single-ticket planning run the board ended on a refusal of its plan, as a Needs-you card naming no item of the escalation list, with its plan files still there, and not being settled now. A card
 * that still holds its workspace is left to whoever may be answering it there, unless an older release parked it (A11-473's); a talk session is a person's.
 */
function isParkedRefusal(ctx: PoolContext, entry: Entry, release: string): boolean {
  const { outcome } = entry;
  if (!isSingleFinishedPlanning(ctx, entry)) return false;
  if (outcome?.kind !== "needs-human" || outcome.unreadable === true || escalationItem(outcome.escalation) !== undefined) return false;
  if (NOT_A_REFUSAL.some((words) => outcome.reason.startsWith(words))) return false;
  if (entry.workspace !== undefined && (entry.toolVersion ?? entry.toolRoot) === release) return false;
  const { name, dir } = runPlace(ctx, entry);
  const planDir = planDirOf(ctx, entry.ticket.key);
  return !ctx.attaching.has(name) && wrotePlanned(dir) && existsSync(planDir) && readdirSync(planDir).length > 0;
}

