// @ts-check

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { canAutoAnswer } from "../decisions/auto-answer.ts";
import { lostLine } from "../outside-calls/outage-lines.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetRun, isPlanning, isSameRun, log, messageOf, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { recordCapDecision, settleCapRound } from "../pool/standoff/pool-cap.ts";
import { recordCycleDecision, settleCycleRound } from "../pool/standoff/pool-cycle.ts";
import { stoppedRound } from "../pool/standoff/pool-feedback-round-end.ts";
import { recordPlannerDecision, recordWorkerRoundEnded, settlePlannerRound } from "../pool/standoff/pool-standoff.ts";
import { underWay } from "../pool/work-under-way.ts";
import { cloneOrNull, isMovable, wrongRepositoryTarget } from "../pool-prepare/pool-org-repos.ts";
import { freshAgentOnce } from "../pool-resume/pool-fresh-agent.ts";
import { settlePlanFolder } from "../pool-ticket-text/plan-file-reading.ts";
import { claimPlanFolder } from "../pool-ticket-text/plan-folder.ts";
import { planFiles as downloadPlanFiles } from "../pool-ticket-text/pool-ticket-text.ts";
import { isCapPlanner } from "../queue/queue-cap.ts";
import type { Entry, Outcome, WorkingOutcome, WrittenOutcome } from "../queue/queue-entries-and-outcomes.ts";
import { recordCurrentStep } from "../queue/queue-run-detail.ts";
import { noteWorking } from "../queue/queue-transitions.ts";
import { hasLogEvent, logEvent } from "../queue/run-log.ts";
import { mergedPullOf, openPullOf } from "../repo-holds/merged-pull.ts";
import { recordPushCheck } from "../repo-holds/push-hold.ts";
import { isAnsweringFeedback } from "../round-limits/feedback-round-end.ts";
import { writtenStep } from "../ticket-source/outcome.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { OUTCOME_FILE, PLAN_DIR } from "../worker-files/worker-files.ts";
import { unmovedOutcome } from "../worktree-ready/clone-organisation.ts";
import { attachBatch } from "./batch-attach.ts";
import { attachAmendedPlanFiles, attachPlan } from "./plan-attach.ts";
import { answerBeforeParking } from "./pool-auto-answer.ts";
import { isOutcomeWritten } from "./pool-outcome.ts";
import { checkoutsOf, checkPush, didWakeWith, didWakeWorker, isLostPushClaim, isPullQueuedRefusal, isWorkersOwnRun, pullSettledPrompt, reasonWithGitError } from "./pool-push-check.ts";
import type { CheckedPushEnd, HeldLostPush, LostPushHandBack, PlannerSettling, ProposedEditOutcome, PullSettling, Say, SettledEdit, TicketOnce, UndecidedRound, WrongRepositoryOutcome } from "./pool-settle.types.ts";
import { completeDone, handBackOfEdit, isWaitingToRetryWrite, resultWriteFailed } from "./result-completion.ts";
import { appendOutcomes, roundEndsAt } from "./round-records.ts";
import { end, finishRun, refuseOnce, settleFailed, whileHolding } from "./run-end.ts";
export { reviewAtHead } from "../pr-state-machine/settle-and-review.ts";
export { resettleRefusedPlans } from "./parked-plans.ts";
export { blockedPullsOf, headCommitsOf, pullFilesOf, pullHeadsOf } from "./pull-reads.ts";
export { NOT_COMPLETED_NOTE } from "./result-completion.ts";
export { recordReplacedRound } from "./round-records.ts";
export { close, end, restoreStranded, restoreWorkingState } from "./run-end.ts";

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
  if (canAutoAnswer(context.settings.autoAnswer, entry, outcome)) return settleInBackground(context, answerBeforeParking(context, entry, { outcome, park: (current) => end(context, current, outcome) }), settleFailed(entry));
  if (outcome.kind !== "planned") return end(context, entry, outcome);
  if (!isPlanning(context, entry)) return refuseOnce(context, entry, { refusal: "the worker wrote a planned outcome, but its run was not a planning run" });
  const attach = entry.batch === undefined ? attachPlan(context, entry) : attachBatch(context, entry);
  settleInBackground(context, attach, (error) => log(lostLine(`${entry.batch ?? entry.ticket.key}'s plan: ${messageOf(error)}`)));
}

/**
 * Settles `work` for a run nothing waits on: a failure is said through `say`, and never stops the board.
 * @param context the pool, which holds the work until it ends
 * @param work the settling, already started
 * @param say what a failure of `work` is said as, given the error
 */
function settleInBackground(context: PoolContext, work: Promise<void>, say: Say): void {
  void underWay(context, "the settling of a run's outcome", work).catch(say);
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
 * A run ended `wrong-repo` (A11-355). When it names a repository of the organisation, the board clones it if this machine has no clone and `tickets.cloneOrganisation` allows it, moves the run there and queues it again, with no person asked; any other `wrong-repo` ends as it
 * always did, handed to a person, in the same pass. Whatever goes wrong while the repository is cloned, the worker's own outcome is what the run ends on: it is never lost to a failure here. The run is held in `attaching` meanwhile, so a
 * tick that sees the same outcome file does not decide twice.
 * A run stopped or started again meanwhile is left as it is, since the person's last word stands.
 * @param context the pool the run is on
 * @param entry the run that ended `wrong-repo`
 * @param outcome the worker's `wrong-repo` outcome, with the repository it names
 */
function settleWrongRepository(context: PoolContext, entry: Entry, outcome: WrongRepositoryOutcome): void {
  if (context.attaching.has(runPlace(context, entry).name)) return;
  if (!isMovable(context, entry)) return end(context, entry, outcome);
  settleInBackground(context, whileHolding(context, entry, () => moveToRepository(context, entry, outcome)), settleFailed(entry));
}

async function moveToRepository(context: PoolContext, entry: Entry, outcome: WrongRepositoryOutcome): Promise<void> {
  const target = await wrongRepositoryTarget(context, entry, outcome.where);
  if (!isSameRun(context, entry)) return;
  if (target === null) return end(context, entry, outcome);
  const repository = await cloneOrNull(context, target);
  if (!isSameRun(context, entry)) return;
  if (repository === null) end(context, entry, unmovedOutcome(context, target, outcome));
  else finishRun(context, entry, { outcome, movedTo: repository });
}

/**
 * A feedback round ended `reviewed` (HEY-83): one that did nothing for a block that stands is a person's, and any other ends on its word.
 * @param context the pool the run is on
 * @param entry the run whose feedback round ended
 */
const settleFeedbackRound = (context: PoolContext, entry: Entry): Promise<void> => whileHolding(context, entry, async () => {
  const stopped = await stoppedRound(context, entry);
  if (!isUnmoved(context, entry)) return;
  end(context, entry, stopped === null ? { kind: "reviewed", prs: entry.review ?? [] } : { kind: "needs-human", reason: stopped });
});

/**
 * Whether the queue still holds the run as `entry` had it, running, or parked with an outcome file corrected since: not stopped, queued again or ended while its reads ran.
 * @param context the pool the run is on
 * @param entry the run as it was when its reads began
 */
function isUnmoved(context: PoolContext, entry: Entry): boolean {
  const held = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  return held !== undefined && stateOf(held) === stateOf(entry);
}

/** What of a run says it has not moved: where it is in the queue, its workspace, and when its agent started and it last ended. `entry` is the run. PURE. */
const stateOf = (entry: Entry): string => JSON.stringify([entry.phase, entry.workspace, entry.startedAt, entry.finishedAt]);

/**
 * Whether the end of `entry`'s feedback round is being read now (HEY-83): its worker has said it is done, so nothing that watches a run at work acts on it.
 * @param context the pool
 * @param entry the run whose feedback round is read
 */
export const isRoundBeingChecked = (context: PoolContext, entry: Entry): boolean => isAnsweringFeedback(entry) && context.attaching.has(runPlace(context, entry).name);

/**
 * The planner's round for a stand-off ended `reviewed` (A11-290): its decision is read, an amended plan is attached to the ticket first, and the decision is recorded on the run.
 * @param context the pool the run is on
 * @param entry the run in a stand-off, whose planner's round ended
 */
const settleStandoffPlanner = (context: PoolContext, entry: Entry): Promise<void> =>
  settlePlannerOf(context, entry, { what: "the planner's round for a stand-off", decide: () => settlePlannerRound(context, entry, () => attachAmendedPlan(context, entry)), record: (key, decided) => recordPlannerDecision(context, key, decided) });

/**
 * A planner's round ended `reviewed`: `decide` reads its decision and attaches an amended plan first; the round then ends as any review round does, and `record` writes the decision on the run. A decision that cannot be taken (none written, or an amended plan
 * the board refuses or cannot attach) starts the same planner's round once more with a fresh agent (A11-490), and the second time ends the round for a person with `what` and the reason.
 * @param context the pool the run is on
 * @param entry the run whose planner's round ended
 * @param settling what settles the round: `what` names it, `decide` reads its decision and `record` writes the decision on the run
 * @param settling.what the round's name, for the reason a person reads
 * @param settling.decide reads the decision and attaches any amended plan, giving the decision or the words that refuse it
 * @param settling.record writes the decision on the run once it is taken
 */
async function settlePlannerOf<Decided>(context: PoolContext, entry: Entry, { what, decide, record }: PlannerSettling<Decided>): Promise<void> {
  return whileHolding(context, entry, async () => {
    const settled = await decide();
    if (!isSameRun(context, entry)) return;
    if ("refused" in settled) return endUndecided(context, entry, { what, refused: settled.refused });
    end(context, entry, { kind: "reviewed", prs: entry.review ?? [] });
    record(entry.ticket.key, settled.decided);
  });
}

/**
 * The planner's round `entry` (`what` names it) left no decision the board can take, for the reason `refused`: the same round starts once more with a fresh agent, told why (A11-490), and the second time it ends for a
 * person with `what` and the reason.
 * @param context the pool's context
 * @param entry the run whose planner's round left no decision
 * @param settling the round's name and the reason it was refused
 * @param settling.what the round's name, for the reason a person reads
 * @param settling.refused the reason the round's decision was refused
 */
function endUndecided(context: PoolContext, entry: Entry, { what, refused }: UndecidedRound): void {
  if (!freshAgentOnce(context, entry, { site: "planner-no-decision", why: `${what} left no usable decision (${refused})` })) end(context, entry, { kind: "needs-human", reason: `${what}: ${refused}` });
}

/**
 * The planner's round for a run at the board's round cap ended `reviewed` (A11-343): its decision is read, an amended plan is attached first, and the decision is recorded on the run: one more round of the worker with the Decision, or a wait on a ticket. A
 * decision that cannot be taken ends the round with the reason: the board shows it as a failure, not as a question.
 * @param context the pool the run is on
 * @param entry the run at the board's round cap, whose planner's round ended
 */
const settleCapPlanner = (context: PoolContext, entry: Entry): Promise<void> =>
  settlePlannerOf(context, entry, { what: "the planner's round at the round cap", decide: () => settleCapRound(context, entry, () => attachAmendedPlan(context, entry)), record: (key, decided) => recordCapDecision(context, key, decided) });

/**
 * The planner's round for a wait cycle ended `planned` (A11-497): its decision is read, and its round ends as a planning run's does, with its workspace closed and its record written; the run it replaced goes back on the queue with the
 * blocker relation the planner broke. A decision that cannot be taken ends the round with the reason: the board shows it as a failure, as it does the round cap's, and a Retry puts back the run it replaced.
 * @param context the pool the run is on
 * @param entry the planning run of a wait cycle, whose planner's round ended
 */
function settleCyclePlanner(context: PoolContext, entry: Entry): void {
  const settled = settleCycleRound(context, entry);
  if ("refused" in settled) return end(context, entry, { kind: "needs-human", reason: `the planner's round for a wait cycle: ${settled.refused}` });
  const ends = roundEndsAt(context, entry, { members: [entry], outcomeOf: () => "planned" });
  if (entry.workspace) closeWorkspaceLater(context, entry.workspace);
  forgetRun(context, runPlace(context, entry).name);
  appendOutcomes(context, ends);
  settleInBackground(context, recordCycleDecision(context, entry.ticket.key, settled.decided), settleFailed(entry));
}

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
    keepPlannerFiles(context, key, planDirectory);
  }
}

function keepPlannerFiles(context: PoolContext, key: string, planDirectory: string): void {
  const pathsDirectory = join(ticketDirectory(context.settings, key), "paths");
  mkdirSync(pathsDirectory, { recursive: true });
  const directory = ticketDirectory(context.settings, key);
  claimPlanFolder(directory);
  const returned = readdirSync(planDirectory).map((name) => {
    copyFileSync(join(planDirectory, name), join(pathsDirectory, name));
    return join(pathsDirectory, name);
  });
  const { plan } = context.settings;
  if (plan !== null) settlePlanFolder({ directory, returned, plan, drops: "plans" });
}

/**
 * A worker handed back on lost push access (A11-346): the board pushes the run's branch itself before a person is asked. A push that works is logged and the worker is woken with "access is fine", so no card is raised; one that fails twice keeps the
 * card, with git's error after the worker's reason and in the log. A worker that herdr cannot reach is not told, and the card stands. Nothing is done while the run's last check is still under way.
 * A worker already told once that access is fine, or that its pull request is queued or merged, has more than a push to say, so the board does not wake it again and again.
 * @param context the pool the run is on
 * @param entry the run that handed back on lost push access
 * @param settling the worker's hand-back, and the checkouts of the run's repositories whose push is checked
 * @param settling.outcome the worker's hand-back
 * @param settling.checkouts the checkouts of the run's repositories whose push is checked
 */
async function settleLostPush(context: PoolContext, entry: Entry, { outcome, checkouts }: LostPushHandBack): Promise<void> {
  const { attaching } = context;
  const key = entry.ticket.key;
  const { name } = runPlace(context, entry);
  if (attaching.has(name)) return;
  if (hasLogEvent(context.store.get(), key, (event) => event.kind === "push-check" && event.step !== "failed")) return end(context, entry, outcome);
  attaching.add(name);
  await settleHeldLostPush(context, entry, { outcome, checkouts, name });
}

async function settleHeldLostPush(context: PoolContext, entry: Entry, { outcome, checkouts, name }: HeldLostPush): Promise<void> {
  try {
    await settleCheckedPush(context, entry, { outcome, checkouts });
  } finally {
    context.attaching.delete(name);
  }
}

async function settleCheckedPush(context: PoolContext, entry: Entry, { outcome, checkouts }: LostPushHandBack): Promise<void> {
  const merged = mergedPullOf(context.store.get(), entry);
  if (merged !== undefined) return await settlePullSettled(context, entry, { outcome, state: "merged", url: merged });
  const checked = await checkPush(context, entry, checkouts);
  if (!isSameRun(context, entry)) return;
  if ("unchecked" in checked) return end(context, entry, outcome);
  if (!checked.ok && isPullQueuedRefusal(checked.error)) return await settlePullSettled(context, entry, { outcome, state: "queued", url: openPullOf(entry) });
  const woken = checked.ok && await didWakeWorker(context, entry, checked.repos);
  if (!isSameRun(context, entry)) return;
  endCheckedPush(context, entry, { outcome, checked, woken });
}

function endCheckedPush(context: PoolContext, entry: Entry, { outcome, checked, woken }: CheckedPushEnd): void {
  const { now } = context;
  const key = entry.ticket.key;
  const logged = checked.ok
    ? { kind: "push-check" as const, step: woken ? "passed" as const : "failed" as const, detail: woken ? checked.repos.join(", ") : `the push of ${checked.repos.join(", ")} worked, but herdr would not take the worker the message` }
    : { kind: "push-check" as const, step: "failed" as const, detail: checked.error };
  update(context, (queue) => logEvent(queue, key, { at: now(), body: logged }));
  recordPushCheck(context, key, checked);
  if (woken) return log(`${key}: the board's push worked, so the worker is told access is fine and no card is raised`);
  end(context, entry, checked.ok ? outcome : { ...outcome, reason: reasonWithGitError(outcome.reason, checked.error) });
}

/**
 * A lost-push claim whose pull request is in the merge queue or has merged (HEY-188): no hold is recorded, `push-check` logs `pull-queued` or `pull-merged` with the pull request's address, and the worker is told to finish or refile from main. A worker herdr
 * cannot reach ends as it handed back, its reason saying the repository is not held.
 * @param context the pool
 * @param entry the run that handed back
 * @param settling the hand-back, whether its pull request is in the merge queue or has merged, and the pull request's address when the board knows it
 */
async function settlePullSettled(context: PoolContext, entry: Entry, settling: PullSettling): Promise<void> {
  const { outcome, state, url } = settling;
  const { key, branch } = entry.ticket;
  const woken = await didWakeWith(context, entry, pullSettledPrompt(state, url, { key, branch }));
  if (!isSameRun(context, entry)) return;
  update(context, (queue) => logEvent(queue, key, { at: context.now(), body: { kind: "push-check", step: state === "queued" ? "pull-queued" : "pull-merged", detail: url ?? "" } }));
  const pull = url === undefined ? "its pull request" : url;
  if (woken) return log(`${key}: the push was refused because ${pull} ${state === "queued" ? "is in the merge queue" : "has merged"}; no repository is held, and the worker is told`);
  end(context, entry, { ...outcome, reason: `${outcome.reason}\n\nThe board found ${pull} ${state === "queued" ? "in the merge queue" : "merged"}: that is why the push was refused, it is not lost access, and the repository is not held.` });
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

