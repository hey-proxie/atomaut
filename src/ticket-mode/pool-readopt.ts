// @ts-check
// module: what a pool does with the runs it finds live when it starts up, and with a run it marked crashed whose worker is still there (A11-240)
//
// HERDR DECIDES WHETHER A RUN IS LOST, WHATEVER PHASE THE QUEUE FILE HOLDS IT IN. A run caught `starting` has no workspace on record (`markRunning` records it only after the agent is open), but its herdr name is fixed before
// it opens anything (`runPlace`), so one listing finds it. A run herdr lists with a pane is ADOPTED: a `running` one carries on as it was, a `starting` one is marked running in the workspace herdr lists, and the ordinary
// watch takes over (its outcome file is read, and a workspace with no agent still ends after two listings). An adopted pane is sent no key and no second start (A11-78): it is never in `startedHere`. Its only prompt is the
// watch's resume of a run left idle at a prompt with no outcome (A11-279, `pool-resume.ts`). A run
// herdr does not list, or lists with its pane gone, is LOST IN A RESTART (unless it was `starting`, or `running` with no workspace yet: its agent never opened, so it is queued again as it was, `requeueOrLose`, A11-294), and goes back on the queue once when the board has no pull request on record for it (`loseInRestart`). `unknown` alone does not lose a run: it cannot tell a seat still
// starting from an ended one (`herdr-agents.ts`), only a pane that is gone can, and the watch ends one that never shows an agent.
//
// A RUN ALREADY MARKED CRASHED WHOSE PANE IS WORKING IS TAKEN BACK on the next watch pass (`readoptCrashed`). Only `working` counts: an idle or done pane beside a crashed run may be a worker that has finished.

import { readAgentsAsync, rootPaneOf, type ListedAgent } from "../herdr-agents.ts";
import { publishBoardFigures } from "./board-figures/publish.ts";
import { closeWorkspaceLater } from "./pool-close.ts";
import { type PoolContext } from "./pool-context.ts";
import { filedOf, recordPublishFailure, retryPublishOnce, retryWriterOnce } from "./pool-board-runs.ts";
import { log, messageOf, publishPlace, runMembers, runPlace, update, updateEach, writerPlace } from "./pool-state.ts";
import { takeTicket } from "./pool-start.ts";
import { isParked } from "./board-view/pull-status-and-notes.ts";
import { isLive, type Entry, type Phase, type WriterRun } from "./queue/queue-entries-and-outcomes.ts";
import { markPublishRunning, unpark } from "./queue/queue-transitions.ts";
import { adoptCrashed, adoptStarting, loseInRestart, requeueStarting, agentNotOpened } from "./queue/queue-readopt.ts";
import { joined, markWriterRunning, writerEnded } from "./queue.ts";
import { HERDR_CALL_MS } from "./pool-herdr.ts";
import { capPane, raisePanes } from "./run-scope/cap-pane.ts";
import { runUnitName } from "./run-scope/scope.ts";
import { endLeftProcesses } from "./run-scope/end-left-processes.ts";
import { endLeftScopes } from "./run-scope/end-left-scopes.ts";
import { keepTicketProcesses } from "./ticket-process/pass.ts";

/** Why a publish run or a new-ticket run herdr no longer has is failed. */
const RESTARTED = "the pool restarted while it was running";

/**
 * After a restart: every run the file holds as `starting` or `running` is looked up in herdr's listing by its name. One that herdr lists with a pane is adopted ({@link adoptRun}); one it does not list, or lists with
 * its pane gone, ended lost in a restart and is queued again once if the board has no pull request on record for it ({@link loseInRestart}); its worktree is kept either way. A parked run herdr no longer lists is unparked, keeping its
 * outcome. A publish run or a new-ticket run is adopted the same way when it was starting, and failed when herdr no longer has it. It reads herdr's listing and the queue file and nothing else: a run herdr lists is
 * adopted as it is, its pane sent no key, no prompt and no second start (A11-78). Each run it lists with a pane is put in its scope ({@link capListed}), and then the scopes finished runs left are looked at (`end-left-scopes.ts`, HEY-292).
 */
export async function reconcile(ctx: PoolContext): Promise<void> {
  const { store } = ctx;
  const listed = await listedByName(ctx);
  if (listed === null) return;
  const withPane = panesIn(listed);
  const seen = new Set<string>();
  for (const entry of store.get().entries.filter(isLive)) {
    const { name } = runPlace(ctx, entry);
    if (seen.has(name)) continue;
    seen.add(name);
    const members = runMembers(ctx, entry);
    const agent = withPane(name);
    if (agent === undefined) requeueOrLose(ctx, members, listed.get(name));
    else if (entry.phase === "starting") adoptRun(ctx, members, agent);
  }
  for (const entry of store.get().entries.filter(isParked)) {
    if (!listed.has(runPlace(ctx, entry).name)) update(ctx, (queue) => unpark(queue, entry.ticket.key));
  }
  reconcilePublish(ctx, withPane, listed);
  reconcileWriters(ctx, withPane, listed);
  await capListed(ctx, withPane);
  await endLeftScopes(ctx);
}

/** herdr's listing of the board of `ctx` by agent name, or null when it cannot be read. Listed without holding the loop (A11-282): each unknown agent it lists is a pane read besides. */
async function listedByName(ctx: PoolContext): Promise<ReadonlyMap<string, ListedAgent> | null> {
  const agents = await readAgentsAsync((args) => ctx.herdrCall(args, HERDR_CALL_MS), ctx.session);
  return agents === null ? null : new Map(agents.map((agent) => [agent.label, agent]));
}

/** What `listed` holds for a name, when herdr lists it with a pane. */
const panesIn = (listed: ReadonlyMap<string, ListedAgent>) => (name: string): ListedAgent | undefined => {
  const agent = listed.get(name);
  return agent === undefined || agent.paneless === true ? undefined : agent;
};

/**
 * The runs' scopes and OOM scores, checked again while the instance of `ctx` runs (HEY-141): a herdr that restarted gave its restored panes new shells outside every scope, and the panes that are no run's have
 * herdr's own score. Each run herdr lists with a pane is put in its scope when it is not, a reviewer too, whose peaks are learnt from its scope (HEY-143), and every pane is raised to a run's score, and the scopes a finished run left are ended (`end-left-scopes.ts`, HEY-244). The tickets' own
 * processes are looked after first (HEY-261), since that needs no answer of herdr's.
 * The board's figures (HEY-338) are sent on this minute too, with or without run scopes, and beside the caps, so a slow store delays none.
 */
export async function keepRunsCapped(ctx: PoolContext): Promise<void> {
  await Promise.all([publishBoardFigures(ctx), capRuns(ctx)]);
}

/** The caps and clean-ups of {@link keepRunsCapped} on `ctx`, which a board with no run scopes has none of. */
async function capRuns(ctx: PoolContext): Promise<void> {
  if (ctx.deps.runScopes === undefined) return;
  await keepTicketProcesses(ctx);
  const listed = await listedByName(ctx);
  if (listed === null) return;
  await capListed(ctx, panesIn(listed));
  await raisePanes(ctx);
  await endLeftScopes(ctx);
  await endLeftProcesses(ctx);
}

/** A run herdr lists with a pane, caught `starting`: running in the workspace herdr lists, and then what its start was cut short of is done (the tracker move and claim). */
function adoptRun(ctx: PoolContext, members: readonly Entry[], agent: ListedAgent): void {
  const { now, store } = ctx;
  const seat = seatOrLog(agent, `the run of ${members.map(({ ticket }) => ticket.key).join(", ")}`);
  if (seat === null) return;
  updateEach(ctx, members, (queue, key) => adoptStarting(queue, key, seat.workspace, seat.pane, now()));
  for (const { ticket } of members) {
    const adopted = store.get().entries.find((e) => e.ticket.key === ticket.key);
    if (adopted?.phase === "running") takeBack(ctx, adopted);
  }
}

/** {@link seatOf}, saying in the log what was not adopted when herdr lists the run with no workspace id. */
function seatOrLog(agent: ListedAgent, what: string): Readonly<{ workspace: string; pane: string }> | null {
  const seat = seatOf(agent);
  if (seat === null) log(`herdr lists ${agent.label} with no workspace id, so ${what} caught starting by the restart was not adopted`);
  return seat;
}

/** The workspace herdr lists for a run and its root pane, or null when herdr lists the run with no workspace id (it always gives one, so this is only a listing that cannot be used). */
function seatOf(agent: ListedAgent): Readonly<{ workspace: string; pane: string }> | null {
  return agent.workspace === undefined ? null : { workspace: agent.workspace, pane: rootPaneOf(agent.workspace) };
}

/** What a start does in the tracker once the agent is open, for a run adopted without having done it. A talk session starts none of it. Nothing waits on it: a failure goes to the log. */
function takeBack(ctx: PoolContext, entry: Entry): void {
  if (entry.talk === true) return;
  void takeTicket(ctx, entry).catch((err) => log(`${entry.ticket.key}: its ticket could not be taken for the run adopted after a restart (${messageOf(err)})`));
}

/** A run herdr does not list (or lists with its pane gone): requeued as it was when none of its tickets had an agent open (A11-294), lost in the restart when one had (every ticket of a batch's run is ended, and each is queued again by its own pull requests). */
function requeueOrLose(ctx: PoolContext, members: readonly Entry[], leftover: ListedAgent | undefined): void {
  closeLeftover(ctx, leftover);
  if (members.every(agentNotOpened)) updateEach(ctx, members, (queue, key) => requeueStarting(queue, key, ctx.now()));
  else updateEach(ctx, members, (queue, key) => loseInRestart(queue, key, ctx.now()));
}

/** A workspace herdr still lists with no pane is closed first, so the run queued again does not open a second under its name. */
function closeLeftover(ctx: PoolContext, leftover: ListedAgent | undefined): void {
  if (leftover?.workspace !== undefined) closeWorkspaceLater(ctx, leftover.workspace);
}

/** A publish run caught `starting` is adopted when herdr lists its pane, and one herdr no longer has fails, and is started again once when it posted nothing (A11-494). */
function reconcilePublish(ctx: PoolContext, withPane: (name: string) => ListedAgent | undefined, listed: ReadonlyMap<string, ListedAgent>): void {
  const { store } = ctx;
  const publish = store.get().publish;
  if (publish === undefined) return;
  const name = publishPlace(ctx, publish).name;
  const agent = withPane(name);
  if (publish.phase === "starting" && agent !== undefined) {
    const seat = seatOrLog(agent, "the publish run");
    if (seat === null) return;
    return update(ctx, (queue) => markPublishRunning(queue, seat.workspace, seat.pane));
  }
  if (unadoptable(publish.phase, name, listed)) failPublish(ctx);
}

/** The publish run of the pool `ctx` failed in the restart, and is started again once when it posted nothing (A11-494). */
function failPublish(ctx: PoolContext): void {
  recordPublishFailure(ctx, RESTARTED);
  retryPublishOnce(ctx);
}

/** Each new-ticket run caught `starting` is adopted when herdr lists its pane, and one herdr no longer has fails, with the tickets it filed, and is queued again once when it filed none (A11-494). */
function reconcileWriters(ctx: PoolContext, withPane: (name: string) => ListedAgent | undefined, listed: ReadonlyMap<string, ListedAgent>): void {
  const { store } = ctx;
  for (const run of store.get().writers ?? []) {
    const name = writerPlace(ctx, run).name;
    const agent = withPane(name);
    if (run.phase === "starting" && agent !== undefined) {
      seatStartingWriter(ctx, run.id, agent);
      continue;
    }
    if (unadoptable(run.phase, name, listed)) failWriter(ctx, run);
  }
}

function seatStartingWriter(ctx: PoolContext, runId: string, agent: ListedAgent): void {
  const seat = seatOrLog(agent, "the new-ticket run");
  if (seat !== null) update(ctx, (queue) => markWriterRunning(queue, runId, seat.workspace, seat.pane));
}

/**
 * Whether a run caught in the restart cannot be adopted: it is still starting, so herdr has no pane for it yet, or
 * it is running but herdr no longer lists its pane.
 * @param phase the run's phase as the queue holds it
 * @param name the run's pane name
 * @param listed the agents herdr lists
 * @returns whether the run cannot be adopted
 */
function unadoptable(phase: Phase, name: string, listed: ReadonlyMap<string, ListedAgent>): boolean {
  return phase === "starting" || (phase === "running" && !listed.has(name));
}

/** The new-ticket run `run` of the pool `ctx` failed in the restart, with the tickets it filed, and is queued again once when it filed none (A11-494). */
function failWriter(ctx: PoolContext, run: WriterRun): void {
  const filed = filedOf(ctx, run);
  update(ctx, (queue) => writerEnded(queue, run.id, { tickets: filed.tickets, failure: joined(RESTARTED, filed.problem) }, ctx.now()));
  retryWriterOnce(ctx, run.id, filed.problem);
}

/** A finished run the board marked crashed that holds no workspace: the kind {@link readoptCrashed} looks for. */
const crashedWithoutPane = (entry: Entry): boolean => entry.phase === "finished" && entry.outcome?.kind === "crashed" && entry.workspace === undefined;

/**
 * Take back each run the board marked crashed whose herdr workspace is listed `working` (A11-240): the worker carried on, so the run is running again in that workspace and pane, with its outcome dropped, and the
 * card says it was marked crashed and found alive. A batch's run is taken back whole, every ticket marked crashed with it. A ticket the board had put back from the working state is moved there and claimed again.
 * `agents` is the listing the pass reads once. Any other status leaves a crashed run crashed.
 */
export function readoptCrashed(ctx: PoolContext, agents: readonly ListedAgent[]): void {
  const { now, store } = ctx;
  const working = new Map(agents.filter((agent) => agent.status === "working").map((agent) => [agent.label, agent]));
  if (working.size === 0) return;
  const taken = new Set<string>();
  for (const entry of store.get().entries.filter(crashedWithoutPane)) {
    const { name } = runPlace(ctx, entry);
    const agent = working.get(name);
    const seat = agent === undefined ? null : seatOf(agent);
    if (taken.has(name) || seat === null) continue;
    taken.add(name);
    const members = store.get().entries.filter((e) => crashedWithoutPane(e) && runPlace(ctx, e).name === name);
    updateEach(ctx, members, (queue, key) => adoptCrashed(queue, key, seat.workspace, seat.pane, now()));
    log(`${members.map(({ ticket }) => ticket.key).join(", ")}: marked crashed, but its worker is working in ${name}, so the run is running again`);
    for (const member of members.filter(({ movedFrom }) => movedFrom === undefined)) takeBack(ctx, store.get().entries.find((e) => e.ticket.key === member.ticket.key) ?? member);
  }
}

/** A run that may have a pane: the name herdr lists it under, the unit its scope is named after, and what the log calls it. */
type Seated = Readonly<{ name: string; runId: string; label: string }>;

/** Scope each run of `ctx` that `withPane` says herdr still lists with a pane, as one started now is (HEY-141): a run open before this release is moved without its pane or herdr being restarted, and one already in its scope has an earlier release's memory cap lifted (HEY-143). */
async function capListed(ctx: PoolContext, withPane: (name: string) => ListedAgent | undefined): Promise<void> {
  const runs = new Map(seatedRuns(ctx).map((run) => [run.name, run]));
  for (const { name, runId, label } of runs.values()) {
    const workspace = withPane(name)?.workspace;
    if (workspace !== undefined) await capPane(ctx, { label, unit: runUnitName(runId), pane: rootPaneOf(workspace) });
  }
}

/** Every run the board of `ctx` holds that may still have a pane: live and parked ticket runs, the publish run, the new-ticket runs, and the reviewers by their seats' labels. */
function seatedRuns(ctx: PoolContext): Seated[] {
  const { entries, publish, writers = [] } = ctx.store.get();
  const tickets = entries.filter((entry) => isLive(entry) || isParked(entry)).map((entry) => {
    const runId = entry.batch ?? entry.ticket.key;
    return { name: runPlace(ctx, entry).name, runId, label: runId };
  });
  const boardRun = (name: string, label: string): Seated => ({ name, runId: name, label });
  const reviewers = [...ctx.deps.reviewerHeads?.keys() ?? []].map((label) => boardRun(label, "the reviewer"));
  return [...tickets, ...(publish === undefined ? [] : [boardRun(publishPlace(ctx, publish).name, "the publish run")]), ...writers.map((run) => boardRun(writerPlace(ctx, run).name, "the new-ticket run")), ...reviewers];
}
