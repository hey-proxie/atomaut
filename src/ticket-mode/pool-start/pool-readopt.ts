// @ts-check

import type { ListedAgent } from "../../agents/herdr-agents.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, publishPlace, runMembers, runPlace, update, updateEach, writerPlace } from "../pool/pool-state.ts";
import { recordPublishFailure, retryPublishOnce, retryWriterOnce } from "../pool-tracker/pool-board-runs.ts";
import { filedOf } from "../pool-tracker/pool-board-runs/tickets-made.ts";
import type { Entry, Phase, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { isLive } from "../queue/queue-entries-and-outcomes.ts";
import { adoptStarting, isAgentNotOpened, loseInRestart, requeueStarting } from "../queue/queue-readopt.ts";
import { markPublishRunning, unpark } from "../queue/queue-transitions.ts";
import { joined, markWriterRunning, writerEnded } from "../queue-store/queue.ts";
import { endLeftScopes } from "../run-scope/end-left-scopes.ts";
import type { AgentLookup, LiveRunReconcile, PaneSeat, WriterReconcile } from "./pool-readopt.types.ts";
import { listedByName, panesIn, seatOf } from "./pool-readopt/herdr-seats.ts";
import { capListed } from "./pool-readopt/run-caps.ts";
import { takeBack } from "./pool-readopt/take-back.ts";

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
export async function readoptRuns(context: PoolContext): Promise<void> {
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
 * A run herdr lists with a pane, caught `starting`: running in the workspace herdr lists, and then what its start was cut short of is done (the tracker move and claim).
 * An adopted pane is sent no key and no second start (A11-78), and its only prompt is the watch's resume of a run left idle at a prompt with no outcome (A11-279, `pool-resume.ts`).
 * The ordinary watch takes over: its outcome file is read, and a workspace with no agent still ends after two listings.
 * @param context the pool's context
 * @param members the queue entries of the run's tickets
 * @param agent the agent herdr lists for the run
 */
function adoptRun(context: PoolContext, members: readonly Entry[], agent: ListedAgent): void {
  const { now, store } = context;
  const seat = seatOrLog(context, agent, `the run of ${members.map(({ ticket }) => ticket.key).join(", ")}`);
  if (seat === null) return;
  updateEach(context, members, (queue, key) => adoptStarting(queue, key, { workspace: seat.workspace, pane: seat.pane, now: now() }));
  for (const { ticket } of members) {
    const adopted = store.get().entries.find((each) => each.ticket.key === ticket.key);
    if (adopted?.phase === "running") takeBack(context, adopted);
  }
}

/**
 * {@link seatOf}, saying in the log what was not adopted when herdr lists the run with no workspace id.
 * @param context the pool whose terminals name the pane
 * @param agent the agent herdr lists
 * @param what the run, as the log names it
 */
function seatOrLog(context: PoolContext, agent: ListedAgent, what: string): PaneSeat | null {
  const seat = seatOf(context, agent);
  if (seat === null) log(`herdr lists ${agent.label} with no workspace id, so ${what} caught starting by the restart was not adopted`);
  return seat;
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
  const seat = seatOrLog(context, agent, "the publish run");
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
  const seat = seatOrLog(context, agent, "the new-ticket run");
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
