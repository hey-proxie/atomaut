// @ts-check

import { type Entry, type Outcome, type ProposedEdit, type WorkingOutcome, type WrittenOutcome } from "../queue/queue-entries-and-outcomes.ts";
import { join } from "node:path";
import { forgetRun, isPlanning, log, messageOf, runMembers, runPlace, isSameRun, update, updateEach } from "../pool/pool-state.ts";
import { OUTCOME_FILE, PLAN_DIR } from "../worker-files/worker-files.ts";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { noteWorking } from "../queue/queue-transitions.ts";
import { outcomeWritten } from "./pool-outcome.ts";
import { writtenStep } from "../ticket-source/outcome.ts";
import { canAutoAnswer } from "../decisions/auto-answer.ts";
import { answerBeforeParking } from "./pool-auto-answer.ts";
import { logEvent, logHas } from "../queue/run-log.ts";
import { recordCurrentStep } from "../queue/queue-run-detail.ts";
import { type Ticket } from "../ticket-source/source.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { freshAgentOnce } from "../pool-resume/pool-fresh-agent.ts";
import { unmovedOutcome } from "../worktree-ready/clone-organisation.ts";
import { cloneOrNull, isMovable, wrongRepositoryTarget } from "../pool-prepare/pool-org-repos.ts";
import { mergedPullOf, openPullOf } from "../repo-holds/merged-pull.ts";
import { checkoutsOf, checkPush, claimsLostPush, isPullQueuedRefusal, isWorkersOwnRun, pullSettledPrompt, reasonWithGitError, wakeWith, wakeWorker, type PullSettled, type PushCheck } from "./pool-push-check.ts";
import { recordPushCheck } from "../repo-holds/push-hold.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { recordPlannerDecision, recordWorkerRoundEnded, settlePlannerRound } from "../pool/standoff/pool-standoff.ts";
import { recordCapDecision, settleCapRound } from "../pool/standoff/pool-cap.ts";
import { isCapPlanner } from "../queue/queue-cap.ts";
import { answersFeedback } from "../round-limits/feedback-round-end.ts";
import { stoppedRound } from "../pool/standoff/pool-feedback-round-end.ts";
import { recordCycleDecision, settleCycleRound } from "../pool/standoff/pool-cycle.ts";
import { planFiles as downloadPlanFiles } from "../pool-ticket-text/pool-ticket-text.ts";
import { roundEndsAt, appendOutcomes } from "./round-records.ts";
import { whileHolding, refuseOnce, settleFailed, end, finishRun } from "./run-end.ts";
import { completeDone, waitingToRetryWrite, resultWriteFailed, handBackOfEdit } from "./result-completion.ts";
import { attachPlan, attachFiles } from "./plan-attach.ts";
import { attachBatch } from "./batch-attach.ts";
export { headCommitsOf, pullHeadsOf, blockedPullsOf, pullFilesOf } from "./pull-reads.ts";
export { recordReplacedRound } from "./round-records.ts";
export { end, restoreStranded, restoreWorkingState, close } from "./run-end.ts";
export { NOT_COMPLETED_NOTE } from "./result-completion.ts";
export { resettleRefusedPlans } from "./parked-plans.ts";
export { reviewAtHead } from "../pr-state-machine/pr-state-machine.ts";

/**
 * A run wrote its outcome: `working` is recorded as its note and the run carries on, a planning run's plan is attached, a `done` completes its ticket,
 * a proposed edit is recorded with the ticket's text, and any other outcome ends the run. An outcome the board cannot end the run on goes back to its worker once ({@link refuseOnce}, A11-489): a kind it refused as it
 * read the file is routed there before the answerer, since the board's refusal is no question of the worker's.
 * @param ctx the pool the run is on
 * @param entry the run whose worker wrote the outcome
 * @param outcome what the worker wrote, as its outcome file read it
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
 * Settles a `reviewed` outcome for the run `entry` on the pool `ctx`: a review run's own answer decides what ends it -- the round cap's planner, a stand-off's, feedback's, or the review itself.
 */
function settleReviewed(ctx: PoolContext, entry: Entry): void {
  if (entry.review === undefined) return refuseOnce(ctx, entry, { refusal: "the worker wrote a reviewed outcome, but its run was not a review run" });
  if (isCapPlanner(entry)) return void settleCapPlanner(ctx, entry).catch(settleFailed(entry));
  if (entry.standoff?.stage === "planner") return void settleStandoffPlanner(ctx, entry).catch(settleFailed(entry));
  if (answersFeedback(entry)) return void settleFeedbackRound(ctx, entry).catch(settleFailed(entry));
  end(ctx, entry, { kind: "reviewed", prs: entry.review });
  if (entry.standoff?.stage === "worker") recordWorkerRoundEnded(ctx, entry.ticket.key);
}

/**
 * Sends the run `entry` on the pool `ctx` back to its planner for an `outcome` that names a wait cycle or a baseless edit, and says whether the run ended here.
 */
function settleCycleOrEdit(ctx: PoolContext, entry: Entry, outcome: Outcome): boolean {
  if (outcome.kind === "planned" && entry.cycleRound !== undefined) { settleCyclePlanner(ctx, entry); return true; }
  if ("edit" in outcome && outcome.edit !== undefined && outcome.edit.base === undefined) { void proposeEdit(ctx, entry, { outcome, edit: outcome.edit }).catch(settleFailed(entry)); return true; }
  return false;
}

/**
 * Settles the checkouts an `outcome` on the pool `ctx` lost its push with, for the run `entry`, and says whether the run ended here.
 */
function settleCheckoutLost(ctx: PoolContext, entry: Entry, outcome: Outcome): boolean {
  const checkouts = claimsLostPush(outcome) && isWorkersOwnRun(ctx, entry) ? checkoutsOf(ctx, entry) : [];
  if (claimsLostPush(outcome) && checkouts.length > 0) { void settleLostPush(ctx, entry, { outcome, checkouts }).catch(settleFailed(entry)); return true; }
  return false;
}

/**
 * Ends the run `entry` on the pool `ctx` for an `outcome` no earlier rung took: done, wrong-repo, a question to answer, an end, a refusal, or the planning run's attach.
 * Nothing waits on the attach, so its own failure is caught here rather than left to stop the board.
 */
function settleEndRungs(ctx: PoolContext, entry: Entry, outcome: Outcome): void {
  if (outcome.kind === "done") return void completeDone(ctx, entry, outcome).catch(settleFailed(entry));
  if (outcome.kind === "wrong-repo") return settleWrongRepo(ctx, entry, outcome);
  if (canAutoAnswer(ctx.settings.autoAnswer, entry, outcome)) return void answerBeforeParking(ctx, entry, { outcome, park: (current) => end(ctx, current, outcome) }).catch(settleFailed(entry));
  if (outcome.kind !== "planned") return end(ctx, entry, outcome);
  if (!isPlanning(ctx, entry)) return refuseOnce(ctx, entry, { refusal: "the worker wrote a planned outcome, but its run was not a planning run" });
  const attach = entry.batch === undefined ? attachPlan(ctx, entry) : attachBatch(ctx, entry);
  attach.catch((err) => log(`${entry.batch ?? entry.ticket.key}'s plan: ${messageOf(err)}`));
}

/**
 * A run's agent wrote `working`: its reason, and the job or declared events and time it waits on, become the run's latest note, for every ticket in the run, and the run carries on. The file's own
 * time says whether it is newer than the note recorded, so reading the same file on every tick changes nothing.
 * A plan attach or result write waiting to be tried again belongs to the outcome the agent has replaced, so both are dropped: its next outcome is written afresh.
 * @param ctx the pool the run is on
 * @param entry the run whose agent is still working
 * @param working the `working` outcome the agent wrote
 * @param working.reason the reason it gave, which becomes the run's latest note
 * @param working.waitingOn the job it waits for, when the wait is not a list of declared events
 * @param working.waits the events the board reads for the worker, when the wait is declared
 * @param working.until when it expects the wait to be over, in milliseconds
 */
function noteStillWorking(ctx: PoolContext, entry: Entry, { reason, waitingOn, waits, until }: WorkingOutcome): void {
  const { attachRetries, now, writeRetries } = ctx;
  attachRetries.delete(runPlace(ctx, entry).name);
  writeRetries.delete(runPlace(ctx, entry).name);
  const path = join(runPlace(ctx, entry).dir, OUTCOME_FILE);
  const at = existsSync(path) ? statSync(path).mtimeMs : now();
  updateEach(ctx, runMembers(ctx, entry), (queue, member) => noteWorking(queue, member, { reason, at, now: now(), wait: { waitingOn, waits, until } }));
}

/**
 * Record the plan step a live run's worker wrote as `currentStep` in its outcome file (A11-219), as written, without settling anything: it is read while the agent works and again when its outcome is settled. A file
 * the run was marked stale on is an earlier run's and says nothing of this one. Reading the same file again changes nothing.
 * @param ctx the pool the run is on
 * @param entry the run whose outcome file is read
 */
export function recordWrittenStep(ctx: PoolContext, entry: Entry): void {
  const { dir } = runPlace(ctx, entry);
  const path = join(dir, OUTCOME_FILE);
  try {
    const step = outcomeWritten(dir) ? writtenStep(readFileSync(path, "utf8")) : null;
    if (step !== null) update(ctx, (queue) => recordCurrentStep(queue, entry.ticket.key, step));
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // A file that cannot be read says no step; the watch reads it for the run's end as it always did, and must not stop the pass for a step.
  }
}

/**
 * A run ended `wrong-repo` (A11-355). When it names a repository of the organisation, the board clones it if this machine has no clone and `tickets.cloneOrganisation` allows it, moves the run there and queues it again, with no person asked; any other `wrong-repo` ends as it
 * always did, handed to a person, in the same pass. Whatever goes wrong while the repository is cloned, the worker's own outcome is what the run ends on: it is never lost to a failure here. The run is held in `attaching` meanwhile, so a
 * tick that sees the same outcome file does not decide twice.
 * A run stopped or started again meanwhile is left as it is, since the person's last word stands.
 * @param ctx the pool the run is on
 * @param entry the run that ended `wrong-repo`
 * @param outcome the worker's `wrong-repo` outcome, with the repository it names
 */
function settleWrongRepo(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "wrong-repo" }>): void {
  if (ctx.attaching.has(runPlace(ctx, entry).name)) return;
  if (!isMovable(ctx, entry)) return end(ctx, entry, outcome);
  void whileHolding(ctx, entry, () => moveToRepo(ctx, entry, outcome)).catch(settleFailed(entry));
}

async function moveToRepo(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "wrong-repo" }>): Promise<void> {
  const target = await wrongRepositoryTarget(ctx, entry, outcome.where);
  if (!isSameRun(ctx, entry)) return;
  if (target === null) return end(ctx, entry, outcome);
  const repo = await cloneOrNull(ctx, target);
  if (!isSameRun(ctx, entry)) return;
  if (repo === null) end(ctx, entry, unmovedOutcome(ctx, target, outcome));
  else finishRun(ctx, entry, { outcome, movedTo: repo });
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

/**
 * The planner's round for a stand-off ended `reviewed` (A11-290): its decision is read, an amended plan is attached to the ticket first, and the decision is recorded on the run.
 * @param ctx the pool the run is on
 * @param entry the run in a stand-off, whose planner's round ended
 */
const settleStandoffPlanner = (ctx: PoolContext, entry: Entry): Promise<void> =>
  settlePlannerOf(ctx, entry, { what: "the planner's round for a stand-off", decide: () => settlePlannerRound(ctx, entry, () => attachAmendedPlan(ctx, entry)), record: (key, decided) => recordPlannerDecision(ctx, key, decided) });

/**
 * A planner's round ended `reviewed`: `decide` reads its decision and attaches an amended plan first; the round then ends as any review round does, and `record` writes the decision on the run. A decision that cannot be taken (none written, or an amended plan
 * the board refuses or cannot attach) starts the same planner's round once more with a fresh agent (A11-490), and the second time ends the round for a person with `what` and the reason.
 * @param ctx the pool the run is on
 * @param entry the run whose planner's round ended
 * @param settling what settles the round: `what` names it, `decide` reads its decision and `record` writes the decision on the run
 * @param settling.what the round's name, for the reason a person reads
 * @param settling.decide reads the decision and attaches any amended plan, giving the decision or the words that refuse it
 * @param settling.record writes the decision on the run once it is taken
 */
async function settlePlannerOf<Decided>(ctx: PoolContext, entry: Entry, { what, decide, record }: Readonly<{
  what: string; decide: () => Promise<Readonly<{ decided: Decided } | { refused: string }>>; record: (key: string, decided: Decided) => void;
}>): Promise<void> {
  return whileHolding(ctx, entry, async () => {
    const settled = await decide();
    if (!isSameRun(ctx, entry)) return;
    if ("refused" in settled) return endUndecided(ctx, entry, { what, refused: settled.refused });
    end(ctx, entry, { kind: "reviewed", prs: entry.review ?? [] });
    record(entry.ticket.key, settled.decided);
  });
}

/**
 * The planner's round `entry` (`what` names it) left no decision the board can take, for the reason `refused`: the same round starts once more with a fresh agent, told why (A11-490), and the second time it ends for a
 * person with `what` and the reason. `ctx` is the pool's.
 */
function endUndecided(ctx: PoolContext, entry: Entry, { what, refused }: Readonly<{ what: string; refused: string }>): void {
  if (!freshAgentOnce(ctx, entry, { site: "planner-no-decision", why: `${what} left no usable decision (${refused})` })) end(ctx, entry, { kind: "needs-human", reason: `${what}: ${refused}` });
}

/**
 * The planner's round for a run at the board's round cap ended `reviewed` (A11-343): its decision is read, an amended plan is attached first, and the decision is recorded on the run: one more round of the worker with the Decision, or a wait on a ticket. A
 * decision that cannot be taken ends the round with the reason: the board shows it as a failure, not as a question.
 * @param ctx the pool the run is on
 * @param entry the run at the board's round cap, whose planner's round ended
 */
const settleCapPlanner = (ctx: PoolContext, entry: Entry): Promise<void> =>
  settlePlannerOf(ctx, entry, { what: "the planner's round at the round cap", decide: () => settleCapRound(ctx, entry, () => attachAmendedPlan(ctx, entry)), record: (key, decided) => recordCapDecision(ctx, key, decided) });

/**
 * The planner's round for a wait cycle ended `planned` (A11-497): its decision is read, and its round ends as a planning run's does, with its workspace closed and its record written; the run it replaced goes back on the queue with the
 * blocker relation the planner broke. A decision that cannot be taken ends the round with the reason: the board shows it as a failure, as it does the round cap's, and a Retry puts back the run it replaced.
 * @param ctx the pool the run is on
 * @param entry the planning run of a wait cycle, whose planner's round ended
 */
function settleCyclePlanner(ctx: PoolContext, entry: Entry): void {
  const settled = settleCycleRound(ctx, entry);
  if ("refused" in settled) return end(ctx, entry, { kind: "needs-human", reason: `the planner's round for a wait cycle: ${settled.refused}` });
  const ends = roundEndsAt(ctx, entry, { members: [entry], outcomeOf: () => "planned" });
  if (entry.workspace) closeWorkspaceLater(ctx, entry.workspace);
  forgetRun(ctx, runPlace(ctx, entry).name);
  appendOutcomes(ctx, ends);
  recordCycleDecision(ctx, entry.ticket.key, settled.decided).catch(settleFailed(entry));
}

/**
 * Attach the amended plan a stand-off's planner wrote in its plan folder (A11-290), through the checks and the stamp a planning run's plan gets, and read the plan back so the reviewer's next brief holds the amended decisions. Null once it is attached, else
 * the words that refuse it.
 * @param ctx the pool the run is on
 * @param entry the stand-off's or cap's run whose planner wrote an amended plan
 */
async function attachAmendedPlan(ctx: PoolContext, entry: Entry): Promise<string | null> {
  const key = entry.ticket.key;
  const planDir = join(ticketDir(ctx.settings, key), PLAN_DIR);
  const refusal = await attachAmendedFiles(ctx, key, planDir);
  if (refusal !== null) return refusal;
  await readPlanBack(ctx, entry, planDir);
  return null;
}

async function attachAmendedFiles(ctx: PoolContext, key: string, planDir: string): Promise<string | null> {
  try {
    const refused = await attachFiles(ctx, key, planDir);
    return refused === null ? null : refused.outcome.reason;
  } catch (err) {
    return `the amended plan could not be attached (${messageOf(err)})`;
  }
}

/**
 * The plan as the tracker holds it, downloaded again into the folder the reviewer's brief reads it from. A download that fails leaves the planner's own files there instead, which are what was attached.
 * @param ctx the pool the run is on
 * @param entry the run whose plan is read back
 * @param planDir the plan folder the reviewer's brief reads
 */
async function readPlanBack(ctx: PoolContext, entry: Entry, planDir: string): Promise<void> {
  const key = entry.ticket.key;
  try {
    const fresh = await ctx.source.read(key);
    await downloadPlanFiles(ctx, fresh ?? entry.ticket);
  } catch (err) {
    log(`${key}: the amended plan could not be downloaded again (${messageOf(err)}); the reviewer reads the files the planner wrote`);
    keepPlannerFiles(ctx, key, planDir);
  }
}

function keepPlannerFiles(ctx: PoolContext, key: string, planDir: string): void {
  const pathsDir = join(ticketDir(ctx.settings, key), "paths");
  mkdirSync(pathsDir, { recursive: true });
  for (const name of readdirSync(planDir)) copyFileSync(join(planDir, name), join(pathsDir, name));
}

/**
 * A worker handed back on lost push access (A11-346): the board pushes the run's branch itself before a person is asked. A push that works is logged and the worker is woken with "access is fine", so no card is raised; one that fails twice keeps the
 * card, with git's error after the worker's reason and in the log. A worker that herdr cannot reach is not told, and the card stands. Nothing is done while the run's last check is still under way.
 * A worker already told once that access is fine, or that its pull request is queued or merged, has more than a push to say, so the board does not wake it again and again.
 * @param ctx the pool the run is on
 * @param entry the run that handed back on lost push access
 * @param settling the worker's hand-back, and the checkouts of the run's repositories whose push is checked
 * @param settling.outcome the worker's hand-back
 * @param settling.checkouts the checkouts of the run's repositories whose push is checked
 */
async function settleLostPush(ctx: PoolContext, entry: Entry, { outcome, checkouts }: Readonly<{ outcome: Extract<Outcome, { kind: "needs-human" }>; checkouts: readonly string[] }>): Promise<void> {
  const { attaching } = ctx;
  const key = entry.ticket.key;
  const { name } = runPlace(ctx, entry);
  if (attaching.has(name)) return;
  if (logHas(ctx.store.get(), key, (event) => event.kind === "push-check" && event.step !== "failed")) return end(ctx, entry, outcome);
  attaching.add(name);
  await settleHeldLostPush(ctx, entry, { outcome, checkouts, name });
}

async function settleHeldLostPush(ctx: PoolContext, entry: Entry, { outcome, checkouts, name }: Readonly<{ outcome: Extract<Outcome, { kind: "needs-human" }>; checkouts: readonly string[]; name: string }>): Promise<void> {
  try {
    await settleCheckedPush(ctx, entry, { outcome, checkouts });
  } finally {
    ctx.attaching.delete(name);
  }
}

async function settleCheckedPush(ctx: PoolContext, entry: Entry, { outcome, checkouts }: Readonly<{ outcome: Extract<Outcome, { kind: "needs-human" }>; checkouts: readonly string[] }>): Promise<void> {
  const merged = mergedPullOf(ctx.store.get(), entry);
  if (merged !== undefined) return await settlePullSettled(ctx, entry, { outcome, state: "merged", url: merged });
  const checked = await checkPush(ctx, entry, checkouts);
  if (!isSameRun(ctx, entry)) return;
  if ("unchecked" in checked) return end(ctx, entry, outcome);
  if (!checked.ok && isPullQueuedRefusal(checked.error)) return await settlePullSettled(ctx, entry, { outcome, state: "queued", url: openPullOf(entry) });
  const woken = checked.ok && await wakeWorker(ctx, entry, checked.repos);
  if (!isSameRun(ctx, entry)) return;
  endCheckedPush(ctx, entry, { outcome, checked, woken });
}

function endCheckedPush(ctx: PoolContext, entry: Entry, { outcome, checked, woken }: Readonly<{ outcome: Extract<Outcome, { kind: "needs-human" }>; checked: Exclude<PushCheck, { unchecked: true }>; woken: boolean }>): void {
  const { now } = ctx;
  const key = entry.ticket.key;
  const logged = checked.ok
    ? { kind: "push-check" as const, step: woken ? "passed" as const : "failed" as const, detail: woken ? checked.repos.join(", ") : `the push of ${checked.repos.join(", ")} worked, but herdr would not take the worker the message` }
    : { kind: "push-check" as const, step: "failed" as const, detail: checked.error };
  update(ctx, (queue) => logEvent(queue, key, { at: now(), body: logged }));
  recordPushCheck(ctx, key, checked);
  if (woken) return log(`${key}: the board's push worked, so the worker is told access is fine and no card is raised`);
  end(ctx, entry, checked.ok ? outcome : { ...outcome, reason: reasonWithGitError(outcome.reason, checked.error) });
}

/**
 * A lost-push claim whose pull request is in the merge queue or has merged (HEY-188): no hold is recorded, `push-check` logs `pull-queued` or `pull-merged` with the pull request's address, and the worker is told to finish or refile from main. A worker herdr
 * cannot reach ends as it handed back, its reason saying the repository is not held.
 * @param ctx the pool
 * @param entry the run that handed back
 * @param settling the hand-back, whether its pull request is in the merge queue or has merged, and the pull request's address when the board knows it
 */
async function settlePullSettled(ctx: PoolContext, entry: Entry, settling: Readonly<{ outcome: Extract<Outcome, { kind: "needs-human" }>; state: PullSettled; url: string | undefined }>): Promise<void> {
  const { outcome, state, url } = settling;
  const { key, branch } = entry.ticket;
  const woken = await wakeWith(ctx, entry, pullSettledPrompt(state, url, { key, branch }));
  if (!isSameRun(ctx, entry)) return;
  update(ctx, (queue) => logEvent(queue, key, { at: ctx.now(), body: { kind: "push-check", step: state === "queued" ? "pull-queued" : "pull-merged", detail: url ?? "" } }));
  const pull = url === undefined ? "its pull request" : url;
  if (woken) return log(`${key}: the push was refused because ${pull} ${state === "queued" ? "is in the merge queue" : "has merged"}; no repository is held, and the worker is told`);
  end(ctx, entry, { ...outcome, reason: `${outcome.reason}\n\nThe board found ${pull} ${state === "queued" ? "in the merge queue" : "merged"}: that is why the push was refused, it is not lost access, and the repository is not held.` });
}

/**
 * Record a worker's proposed edit to its ticket's text with the text the tracker holds now, which Apply checks the ticket still holds (A11-91), then
 * record the outcome it came with. The ticket is not changed. A planning or review run proposes none, and one whose ticket cannot be read is handed
 * to a person.
 * The guard is released before settle is called, and nothing awaits until then: the completion or end it starts takes `attaching` itself before its first await, so a tick that sees this outcome again finds the run already held.
 * @param ctx the pool the run is on
 * @param entry the run whose worker proposed the edit
 * @param proposal the worker's outcome that came with the edit, and the edit
 * @param proposal.outcome the worker's outcome that came with the edit
 * @param proposal.edit the proposed edit to the ticket's text
 */
async function proposeEdit(ctx: PoolContext, entry: Entry, { outcome, edit }: Readonly<{ outcome: Extract<Outcome, { kind: "checked" | "done" | "needs-human" }>; edit: ProposedEdit }>): Promise<void> {
  const key = entry.ticket.key;
  const { name } = runPlace(ctx, entry);
  if (isPlanning(ctx, entry) || entry.review !== undefined) {
    return refuseOnce(ctx, entry, { refusal: `${outcome.reason} (the worker proposed an edit to ${key}'s text from a ${isPlanning(ctx, entry) ? "planning" : "review"} run, which the board does not take)`, edit: true });
  }
  if (ctx.attaching.has(name) || waitingToRetryWrite(ctx, name)) return;
  ctx.attaching.add(name);
  const { base, failure } = await readTicketOnce(ctx, key, name);
  if (!isSameRun(ctx, entry)) return;
  settleEdited(ctx, entry, { outcome, edit, key, base, failure });
}

async function readTicketOnce(ctx: PoolContext, key: string, name: string): Promise<Readonly<{ base: Ticket | null; failure: Readonly<{ err: unknown }> | null }>> {
  try {
    const base = await ctx.source.read(key);
    return { base, failure: null };
  } catch (err) {
    return { base: null, failure: { err } };
  } finally {
    ctx.attaching.delete(name);
  }
}

function settleEdited(ctx: PoolContext, entry: Entry, { outcome, edit, key, base, failure }: Readonly<{ outcome: Extract<Outcome, { kind: "checked" | "done" | "needs-human" }>; edit: ProposedEdit; key: string; base: Ticket | null; failure: Readonly<{ err: unknown }> | null }>): void {
  const unrecorded = (error: string) => `${outcome.reason} (the worker's proposed edit to ${key}'s text could not be recorded: ${error})`;
  if (base === null && failure !== null) return resultWriteFailed(ctx, entry, { err: failure.err, reasonFor: unrecorded, handBack: handBackOfEdit(outcome) });
  if (base === null) return refuseOnce(ctx, entry, { refusal: unrecorded(`the tracker has no ticket ${key}`), edit: true });
  settle(ctx, entry, { ...outcome, edit: { ...edit, base: { title: base.title, description: base.description } } });
}

