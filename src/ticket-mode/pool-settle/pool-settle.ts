// @ts-check

import { existsSync, readFileSync, statSync } from "node:fs";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";

import { canAutoAnswer } from "../decisions/auto-answer.ts";
import { withUnused } from "../guidance/repeated-question.ts";
import { lostLine } from "../outside-calls/outage-lines.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isPlanning, isSameRun, log, messageOf, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { recordCapDecision, settleCapRound } from "../pool/standoff/pool-cap.ts";
import { recordPlannerDecision, recordWorkerRoundEnded, settlePlannerRound } from "../pool/standoff/pool-standoff.ts";
import { settlePlanFolder } from "../pool-ticket-text/plan-files.ts";
import { claimPlanFolder, inPlanFolder } from "../pool-ticket-text/plan-folder.ts";
import { planFiles as downloadPlanFiles } from "../pool-ticket-text/pool-ticket-text.ts";
import type { Entry, Outcome, WorkingOutcome, WrittenOutcome } from "../queue/queue-entries-and-outcomes.ts";
import { noteWorking } from "../queue/queue-transitions/working-note.ts";
import { isCapPlanner } from "../queue/rounds/queue-cap.ts";
import { recordCurrentStep } from "../queue/steps/queue-run-detail.ts";
import { isAnsweringFeedback } from "../round-limits/feedback-round-end.ts";
import { writtenStep } from "../ticket-source/outcome.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { OUTCOME_FILE, PLAN_DIR } from "../worker-files/worker-files.ts";
import { attachBatch } from "./batch-attach.ts";
import { attachAmendedPlanFiles, attachPlan } from "./plan-attach.ts";
import type { HandedBackOutcome } from "./plan-attach.types.ts";
import { answerBeforeParking } from "./pool-auto-answer.ts";
import type { Park } from "./pool-auto-answer.types.ts";
import { canAnswerFromDecisions } from "./pool-decided-answer.ts";
import { isOutcomeWritten } from "./pool-outcome.ts";
import { checkoutsOf, isLostPushClaim, isWorkersOwnRun } from "./pool-push-check.ts";
import type { ProposedEditOutcome, SettledEdit, TicketOnce } from "./pool-settle.types.ts";
import { settleInBackground } from "./pool-settle/background.ts";
import { settleFeedbackRound } from "./pool-settle/feedback-round.ts";
import { settleLostPush } from "./pool-settle/lost-push.ts";
import { settleCyclePlanner, settlePlannerOf } from "./pool-settle/planner-rounds.ts";
import { settleWrongRepository } from "./pool-settle/wrong-repository.ts";
import { completeDone, handBackOfEdit, isWaitingToRetryWrite, resultWriteFailed } from "./result-completion.ts";
import { end, refuseOnce, settleFailed } from "./run-end.ts";

/**
 * A run wrote its outcome: `working` is recorded as its note and the run carries on, a planning run's plan is attached, a `done` completes its ticket,
 * a proposed edit is recorded with the ticket's text, and any other outcome ends the run. An outcome the board cannot end the run on goes back to its worker once ({@link refuseOnce}, A11-489): a kind it refused as it
 * read the file is routed there before the answerer, since the board's refusal is no question of the worker's.
 * @param context the pool the run is on
 * @param entry the run whose worker wrote the outcome
 * @param outcome what the worker wrote, as its outcome file read it
 */
export function settle(context: PoolContext, entry: Entry, outcome: WrittenOutcome): void {
  recordWrittenStep(context, entry);
  if (outcome.kind === "working") return noteStillWorking(context, entry, outcome);
  if (outcome.kind === "needs-human" && outcome.refused !== undefined) return refuseOnce(context, entry, { refusal: outcome.refused });
  if (outcome.kind === "reviewed") return settleReviewed(context, entry);
  if (didSettleCycleOrEdit(context, entry, outcome) || didSettleCheckoutLost(context, entry, outcome)) return;
  settleEndRungs(context, entry, outcome);
}

/**
 * Settles a `reviewed` outcome for the run `entry` on the pool `context`: a review run's own answer decides what ends it -- the round cap's planner, a stand-off's, feedback's, or the review itself.
 * @param context the pool the run is on
 * @param entry the run whose worker wrote `reviewed`
 */
function settleReviewed(context: PoolContext, entry: Entry): void {
  if (entry.review === undefined) return refuseOnce(context, entry, { refusal: "the worker wrote a reviewed outcome, but its run was not a review run" });
  if (isCapPlanner(entry)) return settleInBackground(context, settleCapPlanner(context, entry), settleFailed(entry));
  if (entry.standoff?.stage === "planner") return settleInBackground(context, settleStandoffPlanner(context, entry), settleFailed(entry));
  if (isAnsweringFeedback(entry)) return settleInBackground(context, settleFeedbackRound(context, entry), settleFailed(entry));
  end(context, entry, { kind: "reviewed", prs: entry.review });
  if (entry.standoff?.stage === "worker") recordWorkerRoundEnded(context, entry.ticket.key);
}

/**
 * Sends the run `entry` on the pool `context` back to its planner for an `outcome` that names a wait cycle or a baseless edit, and says whether the run ended here.
 * @param context the pool the run is on
 * @param entry the run whose worker wrote the outcome
 * @param outcome the worker's outcome
 */
function didSettleCycleOrEdit(context: PoolContext, entry: Entry, outcome: Outcome): boolean {
  if (outcome.kind === "planned" && entry.cycleRound !== undefined) { settleCyclePlanner(context, entry); return true; }
  if ("edit" in outcome && outcome.edit !== undefined && outcome.edit.base === undefined) { settleInBackground(context, proposeEdit(context, entry, { outcome, edit: outcome.edit }), settleFailed(entry)); return true; }
  return false;
}

/**
 * Settles the checkouts an `outcome` on the pool `context` lost its push with, for the run `entry`, and says whether the run ended here.
 * @param context the pool the run is on
 * @param entry the run whose worker wrote the outcome
 * @param outcome the worker's outcome
 */
function didSettleCheckoutLost(context: PoolContext, entry: Entry, outcome: Outcome): boolean {
  const checkouts = isLostPushClaim(outcome) && isWorkersOwnRun(context, entry) ? checkoutsOf(context, entry) : [];
  if (isLostPushClaim(outcome) && checkouts.length > 0) { settleInBackground(context, settleLostPush(context, entry, { outcome, checkouts }), settleFailed(entry)); return true; }
  return false;
}

/**
 * Ends the run `entry` on the pool `context` for an `outcome` no earlier rung took: done, wrong-repo, a question to answer, an end, a refusal, or the planning run's attach.
 * Nothing waits on the attach, so its own failure is caught here rather than left to stop the board.
 * @param context the pool the run is on
 * @param entry the run whose worker wrote the outcome
 * @param outcome the worker's outcome
 */
function settleEndRungs(context: PoolContext, entry: Entry, outcome: Outcome): void {
  if (outcome.kind === "done") return settleInBackground(context, completeDone(context, entry, outcome), settleFailed(entry));
  if (outcome.kind === "wrong-repo") return settleWrongRepository(context, entry, outcome);
  if (canAutoAnswer(context.settings.autoAnswer, entry, outcome) || canAnswerFromDecisions(context, entry, outcome)) return answerOrPark(context, entry, outcome);
  if (outcome.kind !== "planned") return end(context, entry, outcome);
  if (!isPlanning(context, entry)) return refuseOnce(context, entry, { refusal: "the worker wrote a planned outcome, but its run was not a planning run" });
  const attach = entry.batch === undefined ? attachPlan(context, entry) : attachBatch(context, entry);
  settleInBackground(context, attach, (error) => log(lostLine(`${entry.batch ?? entry.ticket.key}'s plan: ${messageOf(error)}`)));
}

/**
 * Tries to answer the question the run `entry` stopped on, and parks it when nothing does, naming any project decision that matched and could not be relied on.
 * @param context the pool the run is on
 * @param entry the run that asks
 * @param outcome the question it stopped on
 */
function answerOrPark(context: PoolContext, entry: Entry, outcome: HandedBackOutcome): void {
  const park: Park = (current, unused) => end(context, current, unused === undefined ? outcome : { ...outcome, reason: withUnused(outcome.reason, unused) });
  settleInBackground(context, answerBeforeParking(context, entry, { outcome, park }), settleFailed(entry));
}

/**
 * A run's agent wrote `working`: its reason, and the job or declared events and time it waits on, become the run's latest note, for every ticket in the run, and the run carries on. The file's own
 * time says whether it is newer than the note recorded, so reading the same file on every tick changes nothing.
 * A plan attach or result write waiting to be tried again belongs to the outcome the agent has replaced, so both are dropped: its next outcome is written afresh.
 * @param context the pool the run is on
 * @param entry the run whose agent is still working
 * @param working the `working` outcome the agent wrote
 * @param working.reason the reason it gave, which becomes the run's latest note
 * @param working.waitingOn the job it waits for, when the wait is not a list of declared events
 * @param working.waits the events the board reads for the worker, when the wait is declared
 * @param working.until when it expects the wait to be over, in milliseconds
 */
function noteStillWorking(context: PoolContext, entry: Entry, { reason, waitingOn, waits, until }: WorkingOutcome): void {
  const { attachRetries, now, writeRetries } = context;
  attachRetries.delete(runPlace(context, entry).name);
  writeRetries.delete(runPlace(context, entry).name);
  const path = join(runPlace(context, entry).dir, OUTCOME_FILE);
  const at = existsSync(path) ? statSync(path).mtimeMs : now();
  updateEach(context, runMembers(context, entry), (queue, member) => noteWorking(queue, member, { reason, at, now: now(), wait: { waitingOn, waits, until } }));
}

/**
 * Record the plan step a live run's worker wrote as `currentStep` in its outcome file (A11-219), as written, without settling anything: it is read while the agent works and again when its outcome is settled. A file
 * the run was marked stale on is an earlier run's and says nothing of this one. Reading the same file again changes nothing.
 * @param context the pool the run is on
 * @param entry the run whose outcome file is read
 */
export function recordWrittenStep(context: PoolContext, entry: Entry): void {
  const { dir } = runPlace(context, entry);
  const path = join(dir, OUTCOME_FILE);
  try {
    const step = isOutcomeWritten(dir) ? writtenStep(readFileSync(path, "utf8")) : null;
    if (step !== null) update(context, (queue) => recordCurrentStep(queue, entry.ticket.key, step));
  } catch {
    // A file that cannot be read says no step; the watch reads it for the run's end as it always did, and must not stop the pass for a step.
  }
}

/**
 * The planner's round for a stand-off ended `reviewed` (A11-290): its decision is read, an amended plan is attached to the ticket first, and the decision is recorded on the run.
 * @param context the pool the run is on
 * @param entry the run in a stand-off, whose planner's round ended
 */
const settleStandoffPlanner = (context: PoolContext, entry: Entry): Promise<void> =>
  settlePlannerOf(context, entry, { what: "the planner's round for a stand-off", decide: () => settlePlannerRound(context, entry, () => attachAmendedPlan(context, entry)), record: (key, decided) => recordPlannerDecision(context, key, decided) });

/**
 * The planner's round for a run at the board's round cap ended `reviewed` (A11-343): its decision is read, an amended plan is attached first, and the decision is recorded on the run: one more round of the worker with the Decision, or a wait on a ticket. A
 * decision that cannot be taken ends the round with the reason: the board shows it as a failure, not as a question.
 * @param context the pool the run is on
 * @param entry the run at the board's round cap, whose planner's round ended
 */
const settleCapPlanner = (context: PoolContext, entry: Entry): Promise<void> =>
  settlePlannerOf(context, entry, { what: "the planner's round at the round cap", decide: () => settleCapRound(context, entry, () => attachAmendedPlan(context, entry)), record: (key, decided) => recordCapDecision(context, key, decided) });

/**
 * Attach the amended plan a stand-off's planner wrote in its plan folder (A11-290), through the checks and the stamp a planning run's plan gets, and read the plan back so the reviewer's next brief holds the amended decisions. Null once it is attached, else
 * the words that refuse it.
 * @param context the pool the run is on
 * @param entry the stand-off's or cap's run whose planner wrote an amended plan
 */
async function attachAmendedPlan(context: PoolContext, entry: Entry): Promise<string | null> {
  const key = entry.ticket.key;
  const planDirectory = join(ticketDirectory(context.settings, key), PLAN_DIR);
  const refusal = await attachAmendedFiles(context, key, planDirectory);
  if (refusal !== null) return refusal;
  await readPlanBack(context, entry, planDirectory);
  return null;
}

async function attachAmendedFiles(context: PoolContext, key: string, planDirectory: string): Promise<string | null> {
  try {
    const refused = await attachAmendedPlanFiles(context, key, planDirectory);
    return refused === null ? null : refused.outcome.reason;
  } catch (error) {
    return `the amended plan could not be attached (${messageOf(error)})`;
  }
}

/**
 * The plan as the tracker holds it, downloaded again into the folder the reviewer's brief reads it from. A download that fails leaves the planner's own files there instead, which are what was attached.
 * @param context the pool the run is on
 * @param entry the run whose plan is read back
 * @param planDirectory the plan folder the reviewer's brief reads
 */
async function readPlanBack(context: PoolContext, entry: Entry, planDirectory: string): Promise<void> {
  const key = entry.ticket.key;
  try {
    const fresh = await context.source.read(key);
    await downloadPlanFiles(context, fresh ?? entry.ticket);
  } catch (error) {
    log(`${key}: the amended plan could not be downloaded again (${messageOf(error)}); the reviewer reads the files the planner wrote`);
    await keepPlannerFiles(context, key, planDirectory);
  }
}

async function keepPlannerFiles(context: PoolContext, key: string, planDirectory: string): Promise<void> {
  const directory = ticketDirectory(context.settings, key);
  const pathsDirectory = join(directory, "paths");
  await mkdir(pathsDirectory, { recursive: true });
  const moves = await claimPlanFolder(directory);
  const returned = await inPlanFolder(directory, () => copiedFiles(planDirectory, pathsDirectory));
  const { plan } = context.settings;
  if (plan !== null) await settlePlanFolder({ directory, returned, plan, drops: "plans", moves });
}

/** The files of `from`, copied into `to` one after another; returns where the copies are. */
async function copiedFiles(from: string, to: string): Promise<string[]> {
  const names = await readdir(from);
  const copies: string[] = [];
  for (const name of names) {
    await copyFile(join(from, name), join(to, name));
    copies.push(join(to, name));
  }
  return copies;
}

/**
 * Record a worker's proposed edit to its ticket's text with the text the tracker holds now, which Apply checks the ticket still holds (A11-91), then
 * record the outcome it came with. The ticket is not changed. A planning or review run proposes none, and one whose ticket cannot be read is handed
 * to a person.
 * The guard is released before settle is called, and nothing awaits until then: the completion or end it starts takes `attaching` itself before its first await, so a tick that sees this outcome again finds the run already held.
 * @param context the pool the run is on
 * @param entry the run whose worker proposed the edit
 * @param proposal the worker's outcome that came with the edit, and the edit
 * @param proposal.outcome the worker's outcome that came with the edit
 * @param proposal.edit the proposed edit to the ticket's text
 */
async function proposeEdit(context: PoolContext, entry: Entry, { outcome, edit }: ProposedEditOutcome): Promise<void> {
  const key = entry.ticket.key;
  const { name } = runPlace(context, entry);
  if (isPlanning(context, entry) || entry.review !== undefined) {
    return refuseOnce(context, entry, { refusal: `${outcome.reason} (the worker proposed an edit to ${key}'s text from a ${isPlanning(context, entry) ? "planning" : "review"} run, which the board does not take)`, edit: true });
  }
  if (context.attaching.has(name) || isWaitingToRetryWrite(context, name)) return;
  context.attaching.add(name);
  const { base, failure } = await readTicketOnce(context, key, name);
  if (!isSameRun(context, entry)) return;
  settleEdited(context, entry, { outcome, edit, key, base, failure });
}

async function readTicketOnce(context: PoolContext, key: string, name: string): Promise<TicketOnce> {
  try {
    const base = await context.source.read(key);
    return { base, failure: null };
  } catch (error) {
    return { base: null, failure: { err: error } };
  } finally {
    context.attaching.delete(name);
  }
}

function settleEdited(context: PoolContext, entry: Entry, { outcome, edit, key, base, failure }: SettledEdit): void {
  const unrecorded = (error: string) => `${outcome.reason} (the worker's proposed edit to ${key}'s text could not be recorded: ${error})`;
  if (base === null && failure !== null) return resultWriteFailed(context, entry, { err: failure.err, reasonFor: unrecorded, handBack: handBackOfEdit(outcome) });
  if (base === null) return refuseOnce(context, entry, { refusal: unrecorded(`the tracker has no ticket ${key}`), edit: true });
  settle(context, entry, { ...outcome, edit: { ...edit, base: { title: base.title, description: base.description } } });
}
