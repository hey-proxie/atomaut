/**
 * The re-seat of a run whose herdr workspace came back under another id: the run takes the one workspace listed under its label.
 */
import { rootPaneOf, type ListedAgent } from "../../agents/herdr-agents.ts";
import { replace, type Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";

/**
 * A run whose herdr workspace came back under another id (a reboot or a herdr restart that restored it anew) is re-seated: when its own workspace is no longer listed and exactly one workspace is listed under its
 * label, the entry takes that workspace and its root pane, so every prompt, read and key reaches the agent that is there. Live and parked runs both, every ticket of a batch. `agents` is the pass's one listing.
 * @param ctx The pool context.
 */
export function reseatMoved(ctx: PoolContext, agents: readonly ListedAgent[]): void {
  const listedIds = new Set(agents.flatMap((agent) => (agent.workspace === undefined ? [] : [agent.workspace])));
  const seen = new Set<string>();
  for (const entry of ctx.store.get().entries.filter((e) => e.workspace !== undefined && (e.phase === "running" || e.phase === "finished"))) {
    reseatMovedRun({ ctx, agents, entry, listedIds, seen });
  }
}

/** What {@link reseatMovedRun} runs over: the pool, the pass's listing, the run, the listed workspace ids and the run names seen. */
type ReseatMovedPr = Readonly<{ ctx: PoolContext; agents: readonly ListedAgent[]; entry: Entry; listedIds: ReadonlySet<string>; seen: Set<string> }>;

/**
 * One run of {@link reseatMoved}: a run whose workspace is gone takes the one listed under its label.
 * @param pr The arguments of the call.
 */
function reseatMovedRun(pr: ReseatMovedPr): void {
  const { ctx, agents, entry, listedIds, seen } = pr;
  const { name } = runPlace(ctx, entry);
  if (seen.has(name) || listedIds.has(entry.workspace ?? "")) return;
  seen.add(name);
  const under = agents.filter((agent) => agent.label === name && agent.workspace !== undefined && agent.paneless !== true);
  if (under.length !== 1) return;
  const workspace = under[0].workspace!;
  const pane = rootPaneOf(workspace);
  updateEach(ctx, runMembers(ctx, entry), (queue, key) => replace(queue, key, (held) => ({ ...held, workspace, pane })));
  log(`${entry.batch ?? entry.ticket.key}: its herdr workspace ${entry.workspace} is gone and ${name} is listed in ${workspace}, so the run now reaches its agent at ${pane}`);
}
