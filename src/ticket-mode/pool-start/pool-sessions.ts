// @ts-check

import { attemptAsync } from "../../lib/attempt.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { HERDR_CALL_MS, herdrRefusal } from "../pool/pool-herdr.ts";
import { forgetRun, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { sessionToResume, talkSession } from "../pool-prepare/pool-prepare/session-resume.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { holdForSession, runOf } from "../queue/queue-transitions.ts";
import type { LeftoverClosing, ListedSeatAgent, ListedWorkspace, Occupant, Refusal, SessionHold, SessionHolding, SessionRun } from "./pool-sessions.types.ts";

/** An agent's statuses that mean it is not doing anything: its workspace is a leftover, and is closed. Any other status (working, blocked on a person) holds the start back. */
const LEFTOVER: ReadonlySet<string> = new Set(["idle", "done", "unknown"]);

/** One herdr workspace and the agent in it: its id, its label, its agent's name and Claude session, and what its agent is doing. */

/** A workspace herdr would not close, and why. */

/**
 * Whether the run is one that resumes a Claude session when it starts: a review round, or a talk session.
 *
 * @param entry the queued run's entry
 */
const isResuming = (entry: Entry): boolean => entry.phase === "queued" && (entry.review !== undefined || entry.talk === true);

/**
 * The workspaces of the runs parked on a person's answer now.
 *
 * @param context the board's state and clock
 */
const parkedWorkspaces = (context: PoolContext): ReadonlySet<string> =>
  new Set(context.store.get().entries.filter(isParked).flatMap(({ workspace }) => (workspace === undefined ? [] : [workspace])));

/**
 * Before the pool starts what is queued: each queued review round and talk session is settled against herdr's workspaces ({@link settleSession}), so a round never
 * starts beside a Talk session that holds its Claude session or its name, and a Talk never starts beside a round. Nothing is read when no such run is queued, or the queue is
 * paused, and herdr that cannot be asked changes nothing. A pass with nothing to settle gets null rather than a resolved promise, so it takes no turn of the event loop.
 *
 * @param context the board's state and clock
 */
export function settleSessions(context: PoolContext): Promise<void> | null {
  const queue = context.store.get();
  const waiting = queue.entries.filter(isResuming);
  return waiting.length === 0 || queue.paused ? null : settleWaiting(context, waiting);
}

/**
 * Settle each queued run in turn. The queue is read again for each run: herdr was asked without holding the loop, and a run parked meanwhile is a person's pane, never a leftover.
 *
 * @param context the board's state and clock
 * @param waiting the queued review rounds and talk sessions
 */
async function settleWaiting(context: PoolContext, waiting: readonly Entry[]): Promise<void> {
  const occupants = await readOccupants(context);
  if (occupants === null) return;
  for (const members of byRun(waiting)) {
    const settled = await attemptAsync(() => settleSession(context, { members, holders: holdersOf(context, members[0], occupants), parked: parkedWorkspaces(context) }));
    if (!settled.ok) log(`${members[0].ticket.key}: what holds its session could not be settled: ${messageOf(settled.error)}`);
  }
}

/**
 * The queued entries grouped by the run they start: a batch's tickets are one, every other entry is its own.
 *
 * @param entries the queued entries to group
 */
function byRun(entries: readonly Entry[]): Entry[][] {
  const runs = new Map<string, Entry[]>();
  for (const entry of entries) runs.set(runOf(entry), [...(runs.get(runOf(entry)) ?? []), entry]);
  return runs.values().toArray();
}

/**
 * Settle one run's queued round or talk sessions against what holds its session (`members` are its tickets: a batch's talk sessions are one run, with one session): a working agent
 * holds it back, with the wait recorded on each; so does a parked run's pane, which is the person's to answer or close and is never a leftover (A11-171). An agent that is idle,
 * done or has no pane is the run's own leftover, and its workspace is closed first, once, said in the log and on each. A workspace herdr will not close holds it back too.
 * The queue is written only when the wait changed or something was closed, so a pass that finds the same hold does not rewrite it.
 *
 * @param context the board's state and clock
 * @param run the queued run to settle
 * @param run.members the queued tickets of the run
 * @param run.holders the workspaces and agents that hold what the run's start needs
 * @param run.parked the workspaces of the runs parked on a person's answer
 */
async function settleSession(context: PoolContext, run: SessionRun): Promise<void> {
  const [entry] = run.members;
  const what = entry.talk === true ? "this talk session" : "this round";
  const working = run.holders.find((o) => !LEFTOVER.has(o.status));
  const waitingForPerson = run.holders.find((o) => run.parked.has(o.workspace));
  const leftovers = working === undefined ? run.holders.filter((o) => !run.parked.has(o.workspace)) : [];
  const { closed, refused } = await closeLeftovers(context, entry, leftovers);
  const wait = waitOf({ working, waitingForPerson, refused });
  const note = closed.length > 0 ? `Closed the Talk session in ${closed.join(", ")} before ${what}` : undefined;
  recordHold(context, { members: run.members, wait, note });
}

/**
 * Close each leftover workspace in turn: the ones herdr closed, and the last one it refused.
 * @param context the board's state and clock
 * @param entry the run the workspaces were held for
 * @param leftovers the workspaces and agents to close
 */
async function closeLeftovers(context: PoolContext, entry: Entry, leftovers: readonly Occupant[]): Promise<LeftoverClosing> {
  const closed: string[] = [];
  let refused: Refusal | null = null;
  for (const occupant of leftovers) {
    const why = await closeLeftover(context, entry, occupant);
    if (why === null) closed.push(occupant.workspace);
    else refused = { workspace: occupant.workspace, why };
  }
  return { closed, refused };
}

/**
 * What a run's start waits for, or undefined when nothing holds it: a working agent, a person's answer, or a workspace herdr would not close.
 * @param holding what holds the run's start
 * @param holding.working the first holder that is not a leftover, if any
 * @param holding.waitingForPerson the first holder whose workspace is parked on a person's answer, if any
 * @param holding.refused the last workspace herdr would not close, if any
 */
function waitOf(holding: SessionHolding): string | undefined {
  const { working, waitingForPerson, refused } = holding;
  if (working !== undefined) return `Waits for the Talk session in ${working.workspace} to end`;
  if (waitingForPerson !== undefined) return `Waits for the person to answer in ${waitingForPerson.workspace}`;
  if (refused !== null) return `Waits for the Talk session in ${refused.workspace}: herdr would not close it (${refused.why})`;
  return undefined;
}

/**
 * Say in the log what was closed, and record the wait on each of the run's tickets where it changed or something was closed.
 * @param context the board's state and clock
 * @param hold the run's tickets, the wait its start holds for, and what was closed
 * @param hold.members the queued tickets of the run
 * @param hold.wait the wait its start holds for, if any
 * @param hold.note what was closed, if anything
 */
function recordHold(context: PoolContext, hold: SessionHold): void {
  const { members, wait, note } = hold;
  if (note !== undefined) log(`${members.map(({ ticket }) => ticket.key).join(", ")}: ${note}`);
  for (const { ticket: { key } } of members) {
    const recorded = context.store.get().entries.find((each) => each.ticket.key === key)?.sessionWait;
    if (wait !== recorded || note !== undefined) update(context, (queue) => holdForSession(queue, key, { wait, note }));
  }
}

/**
 * Close the workspace of a leftover agent. Returns why herdr would not, or null once it is closed.
 *
 * @param context the board's state and clock
 * @param entry the run the workspace was held for
 * @param occupant the workspace and agent to close
 */
async function closeLeftover(context: PoolContext, entry: Entry, occupant: Occupant): Promise<string | null> {
  try {
    return await closeWorkspace(context, entry, occupant);
  } catch (error) {
    return herdrRefusal(error);
  }
}

/**
 * Ask herdr to close the workspace, then forget the run's live state. Throws when herdr refuses.
 * @param context the board's state and clock
 * @param entry the run the workspace was held for
 * @param occupant the workspace and agent to close
 */
async function closeWorkspace(context: PoolContext, entry: Entry, occupant: Occupant): Promise<null> {
  const { herdrCall, settings } = context;
  await herdrCall(["--session", settings.herdrSession, "workspace", "close", occupant.workspace], HERDR_CALL_MS);
  forgetRun(context, runPlace(context, entry).name);
  return null;
}

/**
 * The occupants that hold what `entry`'s start needs: its herdr name, as a workspace's label or an agent's name, or its Claude session.
 *
 * @param context the board's state and clock
 * @param entry the queued run whose start is held
 * @param occupants the workspaces and agents herdr lists
 */
function holdersOf(context: PoolContext, entry: Entry, occupants: readonly Occupant[]): Occupant[] {
  const { name } = runPlace(context, entry);
  const session = entry.talk === true ? talkSession(context, entry) : sessionToResume(context, entry);
  return occupants.filter((o) => o.label === name || o.name === name || (session !== undefined && o.session === session));
}

/**
 * Every workspace herdr lists with its agent, or null when herdr could not be asked. An agent with no workspace id is not listed: it cannot be closed.
 *
 * @param context the board's state and clock
 */
async function readOccupants(context: PoolContext): Promise<Occupant[] | null> {
  try {
    return await listOccupants(context);
  } catch {
    return null;
  }
}

/**
 * The workspaces and agents herdr lists, or null when herdr's answer is not a list of each.
 * @param context the board's state and clock
 */
async function listOccupants(context: PoolContext): Promise<Occupant[] | null> {
  const { herdrCall, settings } = context;
  const workspaces = JSON.parse(await herdrCall(["--session", settings.herdrSession, "workspace", "list"], HERDR_CALL_MS))?.result?.workspaces;
  const agents = JSON.parse(await herdrCall(["--session", settings.herdrSession, "agent", "list"], HERDR_CALL_MS))?.result?.agents;
  if (!Array.isArray(workspaces) || !Array.isArray(agents)) return null;
  const known = new Map<string, Occupant>(workspaces.filter((w) => typeof w?.workspace_id === "string").map((w) => [String(w.workspace_id), occupantOfWorkspace(w)]));
  const named = agents.filter((a) => typeof a?.workspace_id === "string");
  for (const agent of named) mergeAgent(known, agent);
  return known.values().toArray();
}

/**
 * The workspace herdr lists as an occupant: its id, its label and its agent's status; no agent name or session, as the workspace's own list carries none.
 * @param w the workspace herdr listed, already known to name its id
 */
function occupantOfWorkspace(w: ListedWorkspace): Occupant {
  return { workspace: String(w.workspace_id), label: String(w.label ?? ""), name: null, session: null, status: String(w.agent_status ?? "unknown") };
}

/**
 * An agent herdr lists, merged into the occupants it names: its name and session over the workspace's, the workspace's label and status when the agent names none.
 * @param known the occupants read so far, by workspace id, updated in place
 * @param agent the agent herdr listed, already known to name its workspace
 */
function mergeAgent(known: Map<string, Occupant>, agent: ListedSeatAgent): void {
  const before = known.get(String(agent.workspace_id));
  known.set(String(agent.workspace_id), { workspace: String(agent.workspace_id), label: before?.label ?? "", name: typeof agent.name === "string" ? agent.name : null,
    session: typeof agent.agent_session?.value === "string" ? agent.agent_session.value : null, status: String(agent.agent_status ?? before?.status ?? "unknown") });
}
