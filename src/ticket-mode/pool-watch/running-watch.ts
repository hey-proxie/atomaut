/** Each running run's watch on one pass: its status from herdr's listing, its repositories and holds, its dialogs, and how it ends. */
// @ts-check

import { missedAgain, missedByLook, runMembers, runPlace, isSameRun, update, updateEach } from "../pool/pool-state.ts";
import { end, recordWrittenStep, resettleRefusedPlans, settle, isRoundBeingChecked } from "../pool-settle/pool-settle.ts";
import { worktreesIn } from "../pool/pool-paths.ts";
import { observe, recordRepos } from "../queue/queue-transitions.ts";
import { logUnreadBlock } from "../pool-resume/pool-blocked-read.ts";
import { retellDeclined, isUntoldDecline } from "../pool-resume/pool-decline.ts";
import { trustDefectLine } from "../run-environment/trust-defect.ts";
import { join } from "node:path";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { readFileSync } from "node:fs";
import { outcomeWritten, parseOutcome } from "../pool-settle/pool-outcome.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { reseatMoved, resumeAfterRestart, watchIdle } from "../pool-resume/pool-resume.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readoptCrashed } from "../pool-start/pool-readopt.ts";
import { recordOpenedPulls, watchWaitedPulls } from "../pool/waiting/pool-wait-pulls.ts";
import { freshAgentOnce } from "../pool-resume/pool-fresh-agent.ts";
import { readListings } from "./herdr-listing.ts";
import { watchParked, rereadUnreadable } from "./parked-runs.ts";
import { watchPublish } from "./publish-run.ts";
import { watchWriters } from "./writer-runs.ts";
import { type Listed, type RunWatch, stoppedWorking, stillRunning } from "./run-state.ts";
import { pauseRunForHold } from "./run-hold.ts";
import { answerRunDialogs, type RunDialogs } from "./run-dialogs.ts";
import { watchStall } from "./run-stall.ts";

/**
 * Read each live and parked run's status once: record any live run that has ended, and resume any parked one a person has answered.
 * The listings are asked without holding the loop: a synchronous call held every write and every card for as long as herdr took, on every pass.
 * A run left at a prompt is resumed before the watch could end it for having no outcome, and a card parked on a plan refusal is checked again before the unrouted-human-wait signal counts it.
 * Each step that may ask herdr is awaited only when it has something to ask, so a quiet pass takes no turn of the event loop that no test waits for.
 * @param ctx the pool
 */
export async function watch(ctx: PoolContext): Promise<void> {
  const listed = await readListings(ctx);
  if (listed === null) return;
  const { agents, status } = listed;
  readoptCrashed(ctx, agents);
  reseatMoved(ctx, agents);
  await watchResumedRuns(ctx, status);
  await watchAfterRuns(ctx, status);
}

async function watchResumedRuns(ctx: PoolContext, status: ReadonlyMap<string, string>): Promise<void> {
  const resumed = resumeAfterRestart(ctx, status);
  await watchRunning(ctx, status, { resumed: resumed instanceof Promise ? await resumed : resumed, quick: false });
}

async function watchAfterRuns(ctx: PoolContext, status: ReadonlyMap<string, string>): Promise<void> {
  watchParked(ctx, { status, quick: false });
  rereadUnreadable(ctx);
  const resettling = resettleRefusedPlans(ctx);
  if (resettling !== null) await resettling;
  await watchBoardRuns(ctx, { status, quick: false });
}

/** The publish run and the new-ticket runs of `ctx`, watched on `listed`. */
export async function watchBoardRuns(ctx: PoolContext, listed: Listed): Promise<void> {
  if (ctx.store.get().publish?.phase === "running") await watchPublish(ctx, listed);
  if ((ctx.store.get().writers ?? []).some((run) => run.phase === "running")) await watchWriters(ctx, listed);
}

/**
 * Each running run's status, from one listing (label -> status): record its repositories, answer a start dialog, or end it. A batch's run is
 * watched once, through its first ticket: the others have no agent of their own. A run `resumed` this pass is not ended for having no outcome, nor woken for its wait or told of a decline: the status read
 * before its resume prompt is not its answer to it, and the resume already says to re-check its waits. Every run still running is watched for sitting idle at a prompt ({@link watchIdle}, A11-279), by a pass: a quick look (`how.quick`, `quickWatch`) leaves that to it.
 * @param ctx the pool
 * @param status each running run's status, by its label, from the listing
 * @param how which runs were resumed this pass, and whether this is a quick look
 * @param how.resumed the labels of the runs resumed this pass
 * @param how.quick whether this is a quick look
 */
export async function watchRunning(ctx: PoolContext, status: ReadonlyMap<string, string>, how: Pick<RunPass, "resumed" | "quick">): Promise<void> {
  const watched = new Set<string>();
  for (const listed of ctx.store.get().entries.filter((e) => e.phase === "running")) await watchListedRun(ctx, { status, ...how, watched }, listed);
  dropUnwatched(ctx.waitPolls, watched);
  dropUnwatched(ctx.pullReadAt, watched);
}

/** This pass's reads of the running runs, the run labels it has watched, and whether it is a quick look (HEY-281). */
type RunPass = { status: ReadonlyMap<string, string>; resumed: ReadonlySet<string>; watched: Set<string>; quick: boolean };

/**
 * One listed running run, taken as the queue holds it now: the panes are read without holding the loop (A11-282), so the queue moves while a run is
 * watched, and one that ended meanwhile is left. A batch's run is watched once, through its first ticket.
 * @param ctx the pool
 * @param pass this pass's reads and the runs it has watched
 * @param pass.status the listing's status by label
 * @param pass.resumed the runs resumed this pass
 * @param pass.watched the run labels already watched this pass
 * @param pass.quick whether this is a quick look
 * @param listed the run as the listing held it
 */
async function watchListedRun(ctx: PoolContext, pass: RunPass, listed: Entry): Promise<void> {
  const entry = ctx.store.get().entries.find((e) => e.ticket.key === listed.ticket.key);
  if (entry?.phase !== "running") return;
  const place = runPlace(ctx, entry);
  if (pass.watched.has(place.name)) return;
  pass.watched.add(place.name);
  await watchOneRun(ctx, { entry, name: place.name, dir: place.dir, folder: place.folder, resumed: pass.resumed, status: pass.status, quick: pass.quick });
}

/**
 * One running run's watch, past its listing and dialog checks: its repositories and opened pulls, any hold on it, its dialogs, and how it ends. A quick look leaves a run not yet seen up to its start and the pass.
 * @param ctx the pool
 * @param run the run as the queue holds it, with this pass's reads
 */
async function watchOneRun(ctx: PoolContext, run: RunWatch): Promise<void> {
  if (run.quick && ctx.startedHere.has(run.name)) return;
  const seen = run.status.get(run.name);
  if (seen === undefined || seen === "unknown") return endMissingRun(ctx, run, seen);
  await recordRunRepos(ctx, run, seen);
  const pause = await pauseRunForHold(ctx, run, seen);
  if (pause.done) return;
  const dialogs = await answerRunDialogs(ctx, run, seen);
  if (dialogs === null) return;
  await finishRunWatch(ctx, { run, seen, dialogs, outOfAllowance: pause.outOfAllowance });
}

/**
 * A running run whose status the listing lacks: herdr finds no agent in its workspace, and a run missed again is ended as crashed.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the listing's status, or undefined when the listing lacks it
 */
function endMissingRun(ctx: PoolContext, run: RunWatch, seen: string | undefined): void {
  if ((run.quick ? missedByLook : missedAgain)(ctx, run.name)) end(ctx, run.entry, { kind: "crashed", reason: seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace" });
}

/**
 * A running run's repositories and the pull requests it opened: the repos are recorded when the folder's worktrees moved, and its opened pulls are read
 * without holding the loop, whatever its outcome will list (A11-358).
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 */
async function recordRunRepos(ctx: PoolContext, run: RunWatch, seen: string): Promise<void> {
  ctx.misses.delete(run.name);
  if (["working", "idle", "done"].includes(seen)) ctx.startedHere.delete(run.name);
  const repos = worktreesIn(run.folder);
  if (repos.join("\n") !== run.entry.repos.join("\n")) update(ctx, (queue) => recordRepos(queue, run.entry.ticket.key, repos));
  await recordOpenedPulls(ctx, { ...run.entry, repos });
}

/** A running run's ending: the run, its status, what its dialogs read, and its allowance hold. */
type RunFinish = { run: RunWatch; seen: string; dialogs: RunDialogs; outOfAllowance: boolean };

/** A running run's outcome settled: the run, its status, the run after its work was observed, and its allowance hold. */
type RunSettle = { run: RunWatch; seen: string; current: Entry; outOfAllowance: boolean };

/**
 * How a running run's watch ends once its dialogs are answered: its work is observed, and it is settled on its outcome file, or ended and woken as its
 * status says. An idle run out of allowance has not stopped without an outcome, and is not resumed: the allowance is what it waits for (A11-434). A quick look settles an
 * outcome and no more: prompting the run, and ending it for what it has not written, are a pass's to do (HEY-281).
 * @param ctx the pool
 * @param finish the run's watch and what its dialogs read
 * @param finish.run the run as the queue holds it
 * @param finish.seen the pane's status as it was read
 * @param finish.dialogs what the pane's dialogs read
 * @param finish.outOfAllowance whether the run is held out of Claude allowance
 */
async function finishRunWatch(ctx: PoolContext, finish: RunFinish): Promise<void> {
  const { run, seen, dialogs, outOfAllowance } = finish;
  const latest = () => ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key) ?? run.entry;
  const current = observeRunWork(ctx, { run, seen, dialogs });
  if (!dialogs.lane && stoppedWorking(seen) && outcomeWritten(run.dir)) return settleRunOutcome(ctx, { run, seen, current, outOfAllowance });
  if (dialogs.lane || outOfAllowance || run.quick) return;
  const justTold = await retellDeclined(ctx, current, { place: runPlace(ctx, run.entry), seen });
  if (!stillRunning(ctx, run.entry.ticket.key)) return;
  if (seen === "working") await watchStall(ctx, latest(), seen);
  else if (!justTold && !run.resumed.has(run.name) && stoppedWithNoOutcome(ctx, latest(), seen)) endWithNoOutcome(ctx, latest());
  await watchIdle(ctx, latest(), seen);
}

/**
 * A run whose outcome file is there and its agent idle or done: its outcome is read and settled. A run still running after its outcome was read wrote
 * `working`: its idle clock runs, and may mark it stalled, and a decline it was not yet told of is told now, not to a run that just ended.
 * @param ctx the pool
 * @param after the settled run and the reads its ending needs
 * @param after.run the run as the queue held it
 * @param after.seen the pane's status as it was read
 * @param after.current the run as the queue holds it after its work was observed
 * @param after.outOfAllowance whether the run is held out of Claude allowance
 */
async function settleRunOutcome(ctx: PoolContext, after: RunSettle): Promise<void> {
  const { run, seen, current, outOfAllowance } = after;
  const latest = () => ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key) ?? run.entry;
  settle(ctx, current, parseOutcome(readFileSync(join(run.dir, OUTCOME_FILE), "utf8"), { talk: current.talk === true }));
  if (!isSameRun(ctx, current) || isRoundBeingChecked(ctx, current)) return;
  if (run.quick || run.resumed.has(run.name) || outOfAllowance) return;
  if (!ctx.attachRetries.has(run.name) && !ctx.writeRetries.has(run.name)) await watchStall(ctx, current, seen);
  watchWaitedPulls(ctx, latest(), seen);
  await retellDeclined(ctx, latest(), { place: runPlace(ctx, run.entry), seen });
  await watchIdle(ctx, latest(), seen);
}

/**
 * A running run's work, observed as its status says: the line a trust defect reads, the unread block it logs, and the step the worker says it is on,
 * read while it works, so the page shows it as the worker moves on (A11-219). Returns the run as the queue holds it once its work is recorded.
 * @param ctx the pool
 * @param reads the run, its status, and what its dialogs read
 * @param reads.run the run as the queue holds it
 * @param reads.seen the pane's status as it was read
 * @param reads.dialogs what the pane's dialogs read
 * @returns the run after its work was recorded
 */
function observeRunWork(ctx: PoolContext, reads: { run: RunWatch; seen: string; dialogs: RunDialogs }): Entry {
  const { run, seen, dialogs } = reads;
  const promptLine = trustDefectLine(ctx, run.entry, dialogs.prompt);
  const latest = () => ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key) ?? run.entry;
  logUnreadBlock(latest(), seen, dialogs.read);
  updateEach(ctx, runMembers(ctx, run.entry), (queue, member) => observe(queue, member, { status: seen, held: dialogs.lane, prompt: promptLine, now: ctx.now() }));
  const current = latest();
  recordWrittenStep(ctx, current);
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

/** The run `entry`, whose agent stopped with no outcome file, gets one fresh agent on its own branch (A11-490); the second time, it ends `no-outcome`, as it did. `ctx` is the pool's. */
function endWithNoOutcome(ctx: PoolContext, entry: Entry): void {
  if (!freshAgentOnce(ctx, entry, { site: "no-outcome", why: "it stopped without writing an outcome" })) end(ctx, entry, { kind: "no-outcome" });
}

/**
 * Whether a running agent with no outcome file has stopped: it is done, or it went idle after it was seen working. An idle agent whose decline of a safety prompt it has not
 * been told of is not over: the message is what it waits for (A11-174). PURE.
 * @param ctx the pool
 * @param entry the run as the queue holds it
 * @param seen the pane's status as it was read
 */
function stoppedWithNoOutcome(ctx: PoolContext, entry: Entry, seen: string): boolean {
  if (seen === "done") return true;
  if (seen !== "idle" || entry.seenWorking !== true) return false;
  return !isUntoldDecline(ctx, entry);
}
