// @ts-check

import { type ListedAgent, readAgentsAsync, rootPaneOf } from "../../agents/herdr-agents.ts";
import { publishBoardFigures } from "../board-figures/publish.ts";
import { isParked } from "../board-view/crashed-blockers.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { log, messageOf, publishPlace, runMembers, runPlace, update, updateEach, writerPlace } from "../pool/pool-state.ts";
import type { KeyedQueueChange } from "../pool/pool-state.types.ts";
import { underWay } from "../pool/work-under-way.ts";
import { recordPublishFailure, retryPublishOnce, retryWriterOnce } from "../pool-tracker/pool-board-runs.ts";
import { filedOf } from "../pool-tracker/pool-board-runs/tickets-made.ts";
import { type Entry, isLive, type Phase, type WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { adoptCrashed, adoptStarting, isAgentNotOpened, loseInRestart, requeueStarting } from "../queue/queue-readopt.ts";
import type { AdoptedPane } from "../queue/queue-readopt.types.ts";
import { markPublishRunning, unpark } from "../queue/queue-transitions.ts";
import { joined, markWriterRunning, writerEnded } from "../queue-store/queue.ts";
import { capPane, raisePanes } from "../run-scope/cap-pane.ts";
import { endLeftProcesses } from "../run-scope/end-left-processes.ts";
import { endLeftScopes } from "../run-scope/end-left-scopes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { publishSuiteSlotFigures } from "../suite-slot-figures/publish.ts";
import { keepTicketProcesses } from "../ticket-process/pass.ts";
import type { AgentLookup, CrashedRunReadopt, LiveRunReconcile, PaneSeat, Seated, WriterReconcile } from "./pool-readopt.types.ts";
import { takeTicket } from "./pool-start.ts";

/** Why a publish run or a new-ticket run herdr no longer has is failed. */
const RESTARTED = "the pool restarted while it was running";

/**
 * After a restart: every run the file holds as `starting` or `running` is looked up in herdr's listing by its name. One that herdr lists with a pane is adopted ({@link adoptRun}); one it does not list, or lists with
 * its pane gone, ended lost in a restart and is queued again once if the board has no pull request on record for it ({@link loseInRestart}); its worktree is kept either way. A parked run herdr no longer lists is unparked, keeping its
 * outcome. A publish run or a new-ticket run is adopted the same way when it was starting, and failed when herdr no longer has it. It reads herdr's listing and the queue file and nothing else: a run herdr lists is
 * adopted as it is, its pane sent no key, no prompt and no second start (A11-78). Each run it lists with a pane is put in its scope ({@link capListed}), and then the scopes finished runs left are looked at (`end-left-scopes.ts`, HEY-292).
 * Herdr decides whether a run is lost, whatever phase the queue file holds it in.
 * @param context the pool's context
 */
export async function reconcile(context: PoolContext): Promise<void> {
  const listed = await listedByName(context);
  if (listed === null) return;
  const withPane = panesIn(listed);
  reconcileLiveRuns(context, listed, withPane);
  unparkAbsent(context, listed);
  reconcilePublish(context, withPane, listed);
  reconcileWriters(context, withPane, listed);
  await capListed(context, withPane);
  await endLeftScopes(context);
}

function reconcileLiveRuns(context: PoolContext, listed: ReadonlyMap<string, ListedAgent>, withPane: AgentLookup): void {
  const seen = new Set<string>();
  const live = context.store.get().entries.filter(isLive);
  for (const entry of live) {
    const { name } = runPlace(context, entry);
    if (isNewlySeen(seen, name)) reconcileLiveRun(context, entry, { name, listed, withPane });
  }
}

function unparkAbsent(context: PoolContext, listed: ReadonlyMap<string, ListedAgent>): void {
  const parked = context.store.get().entries.filter(isParked);
  for (const entry of parked) {
    if (!listed.has(runPlace(context, entry).name)) update(context, (queue) => unpark(queue, entry.ticket.key));
  }
}

function isNewlySeen(seen: Set<string>, name: string): boolean {
  if (seen.has(name)) return false;
  seen.add(name);
  return true;
}

function reconcileLiveRun(context: PoolContext, entry: Entry, { name, listed, withPane }: LiveRunReconcile): void {
  const members = runMembers(context, entry);
  const agent = withPane(name);
  if (agent === undefined) requeueOrLose(context, members, listed.get(name));
  else if (entry.phase === "starting") adoptRun(context, members, agent);
}

/**
 * herdr's listing of the board of `context` by agent name, or null when it cannot be read. Listed without holding the loop (A11-282): each unknown agent it lists is a pane read besides.
 * A run caught `starting` has no workspace on record, but its herdr name is fixed before it opens anything, so one listing by name finds it.
 * @param context the pool whose herdr agents are read
 */
async function listedByName(context: PoolContext): Promise<ReadonlyMap<string, ListedAgent> | null> {
  const agents = await readAgentsAsync({ run: (arguments_) => context.herdrCall(arguments_, HERDR_CALL_MS), ...context.session });
  return agents === null ? null : new Map(agents.map((agent) => [agent.label, agent]));
}

/** What `listed` holds for a name, when herdr lists it with a pane. */
const panesIn = (listed: ReadonlyMap<string, ListedAgent>) => (name: string): ListedAgent | undefined => {
  const agent = listed.get(name);
  return agent === undefined || agent.paneless === true ? undefined : agent;
};

/**
 * The runs' scopes and OOM scores, checked again while the instance of `context` runs (HEY-141): a herdr that restarted gave its restored panes new shells outside every scope, and the panes that are no run's have
 * herdr's own score. Each run herdr lists with a pane is put in its scope when it is not, a reviewer too, whose peaks are learnt from its scope (HEY-143), and every pane is raised to a run's score, and the scopes a finished run left are ended (`end-left-scopes.ts`, HEY-244). The tickets' own
 * processes are looked after first (HEY-261), since that needs no answer of herdr's.
 * The board's figures (HEY-338) and those of the suite slots (HEY-506) are sent on this minute too, with or without run scopes, and beside the caps, so a slow store delays none.
 * @param context the pool whose herdr agents are read
 */
export async function keepRunsCapped(context: PoolContext): Promise<void> {
  await Promise.all([publishBoardFigures(context), publishSuiteSlotFigures(context), capRuns(context)]);
}

/**
 * The caps and clean-ups of {@link keepRunsCapped} on `context`, which a board with no run scopes has none of.
 * @param context the pool whose herdr agents are read
 */
async function capRuns(context: PoolContext): Promise<void> {
  if (context.deps.runScopes === undefined) return;
  await keepTicketProcesses(context);
  const listed = await listedByName(context);
  if (listed === null) return;
  await capListed(context, panesIn(listed));
  await raisePanes(context);
  await endLeftScopes(context);
  await endLeftProcesses(context);
}

/**
 * A run herdr lists with a pane, caught `starting`: running in the workspace herdr lists, and then what its start was cut short of is done (the tracker move and claim).
 * An adopted pane is sent no key and no second start (A11-78), and its only prompt is the watch's resume of a run left idle at a prompt with no outcome (A11-279, `pool-resume.ts`).
 * The ordinary watch takes over: its outcome file is read, and a workspace with no agent still ends after two listings.
 * @param context the pool's context
 * @param members the queue entries of the run's tickets
 * @param agent the agent herdr lists for the run
 */
function adoptRun(context: PoolContext, members: readonly Entry[], agent: ListedAgent): void {
  const { now, store } = context;
  const seat = seatOrLog(agent, `the run of ${members.map(({ ticket }) => ticket.key).join(", ")}`);
  if (seat === null) return;
  updateEach(context, members, (queue, key) => adoptStarting(queue, key, { workspace: seat.workspace, pane: seat.pane, now: now() }));
  for (const { ticket } of members) {
    const adopted = store.get().entries.find((each) => each.ticket.key === ticket.key);
    if (adopted?.phase === "running") takeBack(context, adopted);
  }
}

/**
 * {@link seatOf}, saying in the log what was not adopted when herdr lists the run with no workspace id.
 * @param agent the agent herdr lists
 * @param what the run, as the log names it
 */
function seatOrLog(agent: ListedAgent, what: string): PaneSeat | null {
  const seat = seatOf(agent);
  if (seat === null) log(`herdr lists ${agent.label} with no workspace id, so ${what} caught starting by the restart was not adopted`);
  return seat;
}

/**
 * The workspace herdr lists for a run and its root pane, or null when herdr lists the run with no workspace id (it always gives one, so this is only a listing that cannot be used).
 * @param agent the agent herdr lists
 */
function seatOf(agent: ListedAgent): PaneSeat | null {
  return agent.workspace === undefined ? null : { workspace: agent.workspace, pane: rootPaneOf(agent.workspace) };
}

/**
 * What a start does in the tracker once the agent is open, for a run adopted without having done it. A talk session starts none of it. Nothing waits on it: a failure goes to the log.
 * @param context the pool's context
 * @param entry the queue entry of the adopted run
 */
function takeBack(context: PoolContext, entry: Entry): void {
  if (entry.talk === true) return;
  void underWay(context, `${entry.ticket.key}: the take of its ticket after a restart`, takeTicket(context, entry)).catch((error) => log(`${entry.ticket.key}: its ticket could not be taken for the run adopted after a restart (${messageOf(error)})`));
}

/**
 * A run herdr does not list (or lists with its pane gone): requeued as it was when none of its tickets had an agent open (A11-294), lost in the restart when one had (every ticket of a batch's run is ended, and each is queued again by its own pull requests).
 * `unknown` alone does not lose a run: it cannot tell a seat still starting from an ended one (`herdr-agents.ts`), only a pane that is gone can, and the watch ends one that never shows an agent.
 * @param context the pool's context
 * @param members the queue entries of the run's tickets
 * @param leftover the workspace herdr still lists for the run, with no pane, if any
 */
function requeueOrLose(context: PoolContext, members: readonly Entry[], leftover: ListedAgent | undefined): void {
  closeLeftover(context, leftover);
  if (members.every(isAgentNotOpened)) updateEach(context, members, (queue, key) => requeueStarting(queue, key, context.now()));
  else updateEach(context, members, (queue, key) => loseInRestart(queue, key, context.now()));
}

/**
 * A workspace herdr still lists with no pane is closed first, so the run queued again does not open a second under its name.
 * @param context the pool's context
 * @param leftover the workspace herdr still lists for the run, if any
 */
function closeLeftover(context: PoolContext, leftover: ListedAgent | undefined): void {
  if (leftover?.workspace !== undefined) closeWorkspaceLater(context, leftover.workspace);
}

/**
 * A publish run caught `starting` is adopted when herdr lists its pane, and one herdr no longer has fails, and is started again once when it posted nothing (A11-494).
 * @param context the pool's context
 * @param withPane what herdr lists with a pane, by name
 * @param listed the agents herdr lists, by name
 */
function reconcilePublish(context: PoolContext, withPane: AgentLookup, listed: ReadonlyMap<string, ListedAgent>): void {
  const { store } = context;
  const publish = store.get().publish;
  if (publish === undefined) return;
  const name = publishPlace(context, publish).name;
  const agent = withPane(name);
  if (agent !== undefined && publish.phase === "starting") return seatStartingPublish(context, agent);
  if (isUnadoptable(publish.phase, name, listed)) failPublish(context);
}

function seatStartingPublish(context: PoolContext, agent: ListedAgent): void {
  const seat = seatOrLog(agent, "the publish run");
  if (seat !== null) update(context, (queue) => markPublishRunning(queue, seat.workspace, seat.pane));
}

/**
 * The publish run of the pool `context` failed in the restart, and is started again once when it posted nothing (A11-494).
 * @param context the pool whose publish run failed
 */
function failPublish(context: PoolContext): void {
  recordPublishFailure(context, RESTARTED);
  retryPublishOnce(context);
}

/**
 * Each new-ticket run caught `starting` is adopted when herdr lists its pane, and one herdr no longer has fails, with the tickets it filed, and is queued again once when it filed none (A11-494).
 * @param context the pool's context
 * @param withPane what herdr lists with a pane, by name
 * @param listed the agents herdr lists, by name
 */
function reconcileWriters(context: PoolContext, withPane: AgentLookup, listed: ReadonlyMap<string, ListedAgent>): void {
  const { store } = context;
  const writers = store.get().writers ?? [];
  for (const run of writers) reconcileWriter(context, run, { withPane, listed });
}

function reconcileWriter(context: PoolContext, run: WriterRun, { withPane, listed }: WriterReconcile): void {
  const name = writerPlace(context, run).name;
  const agent = withPane(name);
  if (agent !== undefined && run.phase === "starting") seatStartingWriter(context, run.id, agent);
  else if (isUnadoptable(run.phase, name, listed)) failWriter(context, run);
}

function seatStartingWriter(context: PoolContext, runId: string, agent: ListedAgent): void {
  const seat = seatOrLog(agent, "the new-ticket run");
  if (seat !== null) update(context, (queue) => markWriterRunning(queue, runId, { workspace: seat.workspace, pane: seat.pane }));
}

/**
 * Whether a run caught in the restart cannot be adopted: it is still starting, so herdr has no pane for it yet, or
 * it is running but herdr no longer lists its pane.
 * @param phase the run's phase as the queue holds it
 * @param name the run's pane name
 * @param listed the agents herdr lists
 * @returns whether the run cannot be adopted
 */
function isUnadoptable(phase: Phase, name: string, listed: ReadonlyMap<string, ListedAgent>): boolean {
  return phase === "starting" || (phase === "running" && !listed.has(name));
}

/**
 * The new-ticket run `run` of the pool `context` failed in the restart, with the tickets it filed, and is queued again once when it filed none (A11-494).
 * @param context the pool whose new-ticket run failed
 * @param run the new-ticket run that failed
 */
function failWriter(context: PoolContext, run: WriterRun): void {
  const filed = filedOf(context, run);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: filed.tickets, failure: joined(RESTARTED, filed.problem) }, now: context.now() }));
  retryWriterOnce(context, run.id, filed.problem);
}

/**
 * A finished run the board marked crashed that holds no workspace: the kind {@link readoptCrashed} looks for.
 * @param entry the queue entry
 */
const isCrashedWithoutPane = (entry: Entry): boolean => entry.phase === "finished" && entry.outcome?.kind === "crashed" && entry.workspace === undefined;

/**
 * Take back each run the board marked crashed whose herdr workspace is listed `working` (A11-240): the worker carried on, so the run is running again in that workspace and pane, with its outcome dropped, and the
 * card says it was marked crashed and found alive. A batch's run is taken back whole, every ticket marked crashed with it. A ticket the board had put back from the working state is moved there and claimed again.
 * `agents` is the listing the pass reads once. Any other status leaves a crashed run crashed. Only `working` counts: an idle or done pane beside a crashed run may be a worker that has finished.
 * @param context the pool's context
 * @param agents the listing the pass reads once
 */
export function readoptCrashed(context: PoolContext, agents: readonly ListedAgent[]): void {
  const { store } = context;
  const working = new Map(agents.filter((agent) => agent.status === "working").map((agent) => [agent.label, agent]));
  if (working.size === 0) return;
  const taken = new Set<string>();
  const crashed = store.get().entries.filter(isCrashedWithoutPane);
  for (const entry of crashed) readoptCrashedRun(context, entry, { working, taken });
}

/** The change that takes each member of a run marked crashed back into `seat`, all at one time, so that the tickets of a batch share their slot. */
const adoptionInto = (seat: AdoptedPane): KeyedQueueChange => (queue, key) => adoptCrashed(queue, key, seat);

function readoptCrashedRun(context: PoolContext, entry: Entry, { working, taken }: CrashedRunReadopt): void {
  const { now, store } = context;
  const { name } = runPlace(context, entry);
  const agent = working.get(name);
  const seat = agent === undefined ? null : seatOf(agent);
  if (seat === null || taken.has(name)) return;
  taken.add(name);
  const members = store.get().entries.filter((each) => isCrashedWithoutPane(each) && runPlace(context, each).name === name);
  updateEach(context, members, adoptionInto({ workspace: seat.workspace, pane: seat.pane, now: now() }));
  log(`${members.map(({ ticket }) => ticket.key).join(", ")}: marked crashed, but its worker is working in ${name}, so the run is running again`);
  for (const member of members) if (member.movedFrom === undefined) takeBack(context, store.get().entries.find((each) => each.ticket.key === member.ticket.key) ?? member);
}

/** A run that may have a pane: the name herdr lists it under, the unit its scope is named after, and what the log calls it. */

/**
 * Scope each run of `context` that `withPane` says herdr still lists with a pane, as one started now is (HEY-141): a run open before this release is moved without its pane or herdr being restarted, and one already in its scope has an earlier release's memory cap lifted (HEY-143).
 * @param context the pool whose runs are capped
 * @param withPane the lookup of each run's pane
 */
async function capListed(context: PoolContext, withPane: AgentLookup): Promise<void> {
  const runs = new Map(seatedRuns(context).map((run) => [run.name, run]));
  for (const { name, runId, label } of runs.values()) {
    const workspace = withPane(name)?.workspace;
    if (workspace !== undefined) await capPane(context, { label, unit: runUnitName(runId), pane: rootPaneOf(workspace) });
  }
}

/**
 * Every run the board of `context` holds that may still have a pane: live and parked ticket runs, the publish run, the new-ticket runs, and the reviewers by their seats' labels.
 * @param context the pool whose runs are listed
 */
function seatedRuns(context: PoolContext): Seated[] {
  const { entries, publish, writers = [] } = context.store.get();
  const tickets = entries.filter((entry) => isLive(entry) || isParked(entry)).map((entry) => {
    const runId = entry.batch ?? entry.ticket.key;
    return { name: runPlace(context, entry).name, runId, label: runId };
  });
  const boardRun = (name: string, label: string): Seated => ({ name, runId: name, label });
  const reviewers = [...(context.deps.reviewerHeads?.keys() ?? [])].map((label) => boardRun(label, "the reviewer"));
  return [...tickets, ...(publish === undefined ? [] : [boardRun(publishPlace(context, publish).name, "the publish run")]), ...writers.map((run) => boardRun(writerPlace(context, run).name, "the new-ticket run")), ...reviewers];
}
