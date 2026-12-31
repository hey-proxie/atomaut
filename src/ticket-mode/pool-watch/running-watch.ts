/** Each running run's watch on one pass: its status from herdr's listing, its repositories and holds, its dialogs, and how it ends. */
// @ts-check

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import { settleHereRuns } from "../check-here/settle.ts";
import { tellOwedDecisions } from "../decision-telling/tell-decision.ts";
import { planStepList } from "../plan-claims/plan-step-sections.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { worktreesIn } from "../pool/pool-paths.ts";
import { isPlanning, isSameRun as sameRun, log, messageOf, missedAgain, missedByLook, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { watchWaitedPulls } from "../pool/waiting/pool-wait-pulls.ts";
import { recordOpenedPulls } from "../pool/waiting/pool-wait-pulls/opened-pulls.ts";
import { reseatMoved } from "../pool-resume/moved-workspaces.ts";
import { logUnreadBlock } from "../pool-resume/pool-blocked-read.ts";
import { isUntoldDecline, reportLostDecline, retellDeclined } from "../pool-resume/pool-decline.ts";
import { freshAgentOnce } from "../pool-resume/pool-fresh-agent.ts";
import { resumeAfterRestart, watchIdle } from "../pool-resume/pool-resume.ts";
import { resettleRefusedPlans } from "../pool-settle/parked-plans.ts";
import { isOutcomeWritten, parseOutcome } from "../pool-settle/pool-outcome.ts";
import { recordWrittenStep, settle } from "../pool-settle/pool-settle.ts";
import { isRoundBeingChecked } from "../pool-settle/pool-settle/feedback-round.ts";
import { end } from "../pool-settle/run-end.ts";
import { readoptCrashed } from "../pool-start/pool-readopt/crashed-readopt.ts";
import { currentPlanText } from "../pool-ticket-text/pool-ticket-text.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { observe, recordRepos } from "../queue/queue-transitions.ts";
import { refreshPlannedSteps } from "../queue/steps/queue-run-detail.ts";
import { trustDefectLine } from "../run-environment/trust-defect.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { watchPublish } from "./board-runs/publish-run.ts";
import { watchWriters } from "./board-runs/writer-runs.ts";
import { readListings } from "./herdr-listing.ts";
import { rereadUnreadable, watchParked } from "./parked-runs.ts";
import { isStillRunning, isStoppedWorking } from "./run-state.ts";
import type { Listed, RunWatch } from "./run-state.types.ts";
import { answerRunDialogs } from "./run-stops/run-dialogs.ts";
import { pauseRunForHold } from "./run-stops/run-hold.ts";
import { watchStall } from "./run-stops/run-stall.ts";
import { isPromptBehindWorking } from "./run-stops/working-screens.ts";
import type { ObserveWorkReads, RunFinish, RunPass, RunSettle } from "./running-watch.types.ts";

/**
 * Read each live and parked run's status once: record any live run that has ended, and resume any parked one a person has answered.
 * The listings are asked without holding the loop: a synchronous call held every write and every card for as long as herdr took, on every pass.
 * A run left at a prompt is resumed before the watch could end it for having no outcome, and a card parked on a plan refusal is checked again before the unrouted-human-wait signal counts it.
 * Each step that may ask herdr is awaited only when it has something to ask, so a quiet pass takes no turn of the event loop that no test waits for.
 * @param context the pool
 */
export async function watch(context: PoolContext): Promise<void> {
  refreshRecordedSteps(context);
  const listed = await readListings(context, { quick: false });
  if (listed === null) return;
  const { agents, status } = listed;
  readoptCrashed(context, agents);
  reseatMoved(context, agents);
  await watchResumedRuns(context, status);
  await watchAfterRuns(context, status);
}

/** The pools whose runs' recorded steps have been read again since the board started. */
const stepsRefreshed = new WeakSet<PoolContext>();

/**
 * Once per board start, read the recorded steps of each run again from its current plan (HEY-587): a run records them only as it starts, so one that started on a superseded plan would show its titles until its next round.
 * A planning run is left, as is a run with no plan on disk; an unreadable plan is logged and leaves its run as it is.
 * @param context the pool
 */
function refreshRecordedSteps(context: PoolContext): void {
  if (stepsRefreshed.has(context)) return;
  stepsRefreshed.add(context);
  const recorded = context.store.get().entries.filter((entry) => entry.plannedSteps !== undefined && !isPlanning(context, entry));
  for (const { ticket } of recorded) refreshStepsOf(context, ticket.key);
}

function refreshStepsOf(context: PoolContext, key: string): void {
  const read = attempt(() => currentPlanText(context, key));
  if (!read.ok) return log(`${key}: ${messageOf(read.error)}, so the steps it recorded are kept`);
  const text = read.value;
  if (text !== null) update(context, (queue) => refreshPlannedSteps(queue, key, planStepList(text)));
}

async function watchResumedRuns(context: PoolContext, status: ReadonlyMap<string, string>): Promise<void> {
  const resumed = resumeAfterRestart(context, status);
  await watchRunning(context, status, { resumed: resumed instanceof Promise ? await resumed : resumed, quick: false });
}

async function watchAfterRuns(context: PoolContext, status: ReadonlyMap<string, string>): Promise<void> {
  const parked = watchParked(context, { status, quick: false });
  if (parked !== null) await parked;
  const unreadable = rereadUnreadable(context);
  if (unreadable !== null) await unreadable;
  const resettling = resettleRefusedPlans(context);
  if (resettling !== null) await resettling;
  await watchBoardRuns(context, { status, quick: false });
}

/** The publish run and the new-ticket runs of `context`, watched on `listed`. */
export async function watchBoardRuns(context: PoolContext, listed: Listed): Promise<void> {
  if (context.store.get().publish?.phase === "running") await watchPublish(context, listed);
  if ((context.store.get().writers ?? []).some((run) => run.phase === "running")) await watchWriters(context, listed);
  if (!listed.quick) settleHereRuns(context);
}

/**
 * Each running run's status, from one listing (label -> status): record its repositories, answer a start dialog, or end it. A batch's run is
 * watched once, through its first ticket: the others have no agent of their own. A run `resumed` this pass is not ended for having no outcome, nor woken for its wait or told of a decline: the status read
 * before its resume prompt is not its answer to it, and the resume already says to re-check its waits. Every run still running is watched for sitting idle at a prompt ({@link watchIdle}, A11-279), by a pass: a quick look (`how.quick`, `quickWatch`) leaves that to it.
 * @param context the pool
 * @param status each running run's status, by its label, from the listing
 * @param how which runs were resumed this pass, and whether this is a quick look
 * @param how.resumed the labels of the runs resumed this pass
 * @param how.quick whether this is a quick look
 */
export async function watchRunning(context: PoolContext, status: ReadonlyMap<string, string>, how: Pick<RunPass, "resumed" | "quick">): Promise<void> {
  const watched = new Set<string>();
  const runningEntries = context.store.get().entries.filter((each) => each.phase === "running");
  for (const listed of runningEntries) await watchListedRun(context, { status, ...how, watched }, listed);
  dropUnwatched(context.waitPolls, watched);
  dropUnwatched(context.pullReadAt, watched);
}

/**
 * One listed running run, taken as the queue holds it now: the panes are read without holding the loop (A11-282), so the queue moves while a run is
 * watched, and one that ended meanwhile is left. A batch's run is watched once, through its first ticket.
 * @param context the pool
 * @param pass this pass's reads and the runs it has watched
 * @param pass.status the listing's status by label
 * @param pass.resumed the runs resumed this pass
 * @param pass.watched the run labels already watched this pass
 * @param pass.quick whether this is a quick look
 * @param listed the run as the listing held it
 */
async function watchListedRun(context: PoolContext, pass: RunPass, listed: Entry): Promise<void> {
  const entry = context.store.get().entries.find((each) => each.ticket.key === listed.ticket.key);
  if (entry?.phase !== "running") return;
  const place = runPlace(context, entry);
  if (pass.watched.has(place.name)) return;
  pass.watched.add(place.name);
  await watchOneRun(context, { entry, name: place.name, dir: place.dir, folder: place.folder, resumed: pass.resumed, status: pass.status, quick: pass.quick });
}

/**
 * One running run's watch, past its listing and dialog checks: its repositories and opened pulls, any hold on it, its dialogs, and how it ends. A quick look leaves a run not yet seen up to its start and the pass.
 * @param context the pool
 * @param run the run as the queue holds it, with this pass's reads
 */
async function watchOneRun(context: PoolContext, run: RunWatch): Promise<void> {
  if (run.quick && context.startedHere.has(run.name)) return;
  const seen = run.status.get(run.name);
  if (seen === undefined || seen === "unknown") return endMissingRun(context, run, seen);
  await recordRunRepos(context, run, seen);
  const pause = await pauseRunForHold(context, run, seen);
  if (pause.done) return;
  const dialogs = await answerRunDialogs(context, run, seen);
  if (dialogs === null) return;
  await finishRunWatch(context, { run, seen, dialogs, outOfAllowance: pause.outOfAllowance });
}

/**
 * A running run whose status the listing lacks: herdr finds no agent in its workspace, and a run missed again is ended as crashed.
 * @param context the pool
 * @param run the run as the queue holds it
 * @param seen the listing's status, or undefined when the listing lacks it
 */
function endMissingRun(context: PoolContext, run: RunWatch, seen: string | undefined): void {
  if ((run.quick ? missedByLook : missedAgain)(context, run.name)) end(context, run.entry, { kind: "crashed", reason: seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace" });
}

/**
 * A running run's repositories and the pull requests it opened: the repos are recorded on every ticket of the run when the folder's worktrees moved (HEY-499: each one's `act` reads them), and its opened pulls are read
 * without holding the loop, whatever its outcome will list (A11-358).
 * @param context the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 */
async function recordRunRepos(context: PoolContext, run: RunWatch, seen: string): Promise<void> {
  context.misses.delete(run.name);
  if (["working", "idle", "done"].includes(seen)) context.startedHere.delete(run.name);
  const repos = worktreesIn(run.folder);
  if (repos.join("\n") !== run.entry.repos.join("\n")) updateEach(context, runMembers(context, run.entry), (queue, member) => recordRepos(queue, member, repos));
  await recordOpenedPulls(context, { ...run.entry, repos });
}

/** The ticket of `run` as the queue of `context` holds it now. */
const latestOf = (context: PoolContext, run: RunWatch): Entry => context.store.get().entries.find((each) => each.ticket.key === run.entry.ticket.key) ?? run.entry;

/**
 * How a running run's watch ends once its dialogs are answered: its work is observed, and it is settled on its outcome file, or ended and woken as its
 * status says. An idle run out of allowance has not stopped without an outcome, and is not resumed: the allowance is what it waits for (A11-434). A quick look settles an
 * outcome and no more: prompting the run, and ending it for what it has not written, are a pass's to do (HEY-281).
 * @param context the pool
 * @param finish the run's watch and what its dialogs read
 * @param finish.run the run as the queue holds it
 * @param finish.seen the pane's status as it was read
 * @param finish.dialogs what the pane's dialogs read
 * @param finish.outOfAllowance whether the run is held out of Claude allowance
 */
async function finishRunWatch(context: PoolContext, finish: RunFinish): Promise<void> {
  const { run, seen, dialogs, outOfAllowance } = finish;
  const current = observeRunWork(context, { run, seen, dialogs });
  if (!dialogs.lane && isStoppedWorking(seen) && isOutcomeWritten(run.dir)) return settleRunOutcome(context, { run, seen, current, outOfAllowance });
  reportLostDecline(context, current);
  if (outOfAllowance || dialogs.lane || run.quick) return;
  const justTold = await tellWhatIsOwed(context, current, { run, seen });
  if (!isStillRunning(context, run.entry.ticket.key)) return;
  if (seen === "working") await watchStall(context, latestOf(context, run), seen);
  else if (!justTold && !run.resumed.has(run.name) && hasStoppedWithNoOutcome(context, latestOf(context, run), seen)) endWithNoOutcome(context, latestOf(context, run));
  await watchIdle(context, latestOf(context, run), seen);
}

/**
 * Tells the run of a decline it was not yet told of, unless it reads working over a prompt the board could not read again (HEY-427): the message's enter would answer it. Then of a Decision it is owed (HEY-629).
 * @param context the pool
 * @param current the run as the queue holds it
 * @param read the run's watch and the pane's status
 * @param read.run the run's watch
 * @param read.seen the pane's status as it was read
 */
async function tellWhatIsOwed(context: PoolContext, current: Entry, { run, seen }: Pick<RunFinish, "run" | "seen">): Promise<boolean> {
  const isUnread = seen === "working" && isPromptBehindWorking(context, run.name);
  const wasToldDecline = !isUnread && await retellDeclined(context, current, { place: runPlace(context, run.entry), seen });
  return await tellOwedDecisions(context, current, run) || wasToldDecline;
}

/**
 * A run whose outcome file is there and its agent idle or done: its outcome is read and settled. A run still running after its outcome was read wrote
 * `working`: its idle clock runs, and may mark it stalled, and a decline it was not yet told of is told now, not to a run that just ended.
 * @param context the pool
 * @param after the settled run and the reads its ending needs
 * @param after.run the run as the queue held it
 * @param after.seen the pane's status as it was read
 * @param after.current the run as the queue holds it after its work was observed
 * @param after.outOfAllowance whether the run is held out of Claude allowance
 */
async function settleRunOutcome(context: PoolContext, after: RunSettle): Promise<void> {
  const { run, seen, current, outOfAllowance } = after;
  const outcome = parseOutcome(readFileSync(join(run.dir, OUTCOME_FILE), "utf8"), { talk: current.talk === true });
  settle(context, current, outcome);
  if (sameRun(context, current)) reportLostDecline(context, current);
  const held = run.quick || run.resumed.has(run.name) || outOfAllowance;
  if (held || !sameRun(context, current) || isRoundBeingChecked(context, current)) return;
  if (!context.attachRetries.has(run.name) && !context.writeRetries.has(run.name)) await watchStall(context, current, seen);
  watchWaitedPulls(context, latestOf(context, run), seen);
  await tellWhatIsOwed(context, latestOf(context, run), { run, seen });
  await watchIdle(context, latestOf(context, run), seen);
}

/**
 * A running run's work, observed as its status says: the line a trust defect reads, the unread block it logs, and the step the worker says it is on,
 * read while it works, so the page shows it as the worker moves on (A11-219). Returns the run as the queue holds it once its work is recorded.
 * @param context the pool
 * @param reads the run, its status, and what its dialogs read
 * @param reads.run the run as the queue holds it
 * @param reads.seen the pane's status as it was read
 * @param reads.dialogs what the pane's dialogs read
 * @returns the run after its work was recorded
 */
function observeRunWork(context: PoolContext, reads: ObserveWorkReads): Entry {
  const { run, seen, dialogs } = reads;
  const promptLine = trustDefectLine(context, run.entry, dialogs.prompt);
  logUnreadBlock(latestOf(context, run), seen, dialogs.read);
  updateEach(context, runMembers(context, run.entry), (queue, member) => observe(queue, member, { status: seen, held: dialogs.lane, prompt: promptLine, now: context.now() }));
  const current = latestOf(context, run);
  recordWrittenStep(context, current);
  return current;
}

/**
 * What was read of a wait belongs to a run that is still running: a run that ended or was stopped leaves nothing behind.
 * @param reads the runs' read marks, by label
 * @param watched the labels watched this pass
 */
function dropUnwatched<T>(reads: Map<string, T>, watched: ReadonlySet<string>): void {
  for (const name of reads.keys()) if (!watched.has(name)) reads.delete(name);
}

/** The run `entry`, whose agent stopped with no outcome file, gets one fresh agent on its own branch (A11-490); the second time, it ends `no-outcome`, as it did. `context` is the pool's. */
function endWithNoOutcome(context: PoolContext, entry: Entry): void {
  if (!freshAgentOnce(context, entry, { site: "no-outcome", why: "it stopped without writing an outcome" })) end(context, entry, { kind: "no-outcome" });
}

/**
 * Whether a running agent with no outcome file has stopped: it is done, or it went idle after it was seen working. An idle agent whose decline of a safety prompt it has not
 * been told of is not over: the message is what it waits for (A11-174). PURE.
 * @param context the pool
 * @param entry the run as the queue holds it
 * @param seen the pane's status as it was read
 */
function hasStoppedWithNoOutcome(context: PoolContext, entry: Entry, seen: string): boolean {
  if (seen === "done") return true;
  if (seen !== "idle" || entry.seenWorking !== true) return false;
  return !isUntoldDecline(context, entry);
}
