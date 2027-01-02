/**
 * The re-seat of a run whose herdr workspace came back under another id: the run takes the one workspace listed under its label.
 */
import type { ListedAgent } from "../../agents/herdr-agents.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { terminalsOf } from "../terminals/terminals-of.ts";
import type { ReseatMovedPr } from "./moved-workspaces.types.ts";

/**
 * A run whose herdr workspace came back under another id (a reboot or a herdr restart that restored it anew) is re-seated: when its own workspace is no longer listed and exactly one workspace is listed under its
 * label, the entry takes that workspace and its root pane, so every prompt, read and key reaches the agent that is there. Live and parked runs both, every ticket of a batch. `agents` is the pass's one listing.
 * @param context The pool context.
 */
export function reseatMoved(context: PoolContext, agents: readonly ListedAgent[]): void {
  const listedIds = new Set(agents.flatMap((agent) => (agent.workspace === undefined ? [] : [agent.workspace])));
  const seen = new Set<string>();
  const withWorkspace = context.store.get().entries.filter((error) => error.workspace !== undefined && (error.phase === "running" || error.phase === "finished"));
  for (const entry of withWorkspace) {
    reseatMovedRun({ ctx: context, agents, entry, listedIds, seen });
  }
}

/**
 * One run of {@link reseatMoved}: a run whose workspace is gone takes the one listed under its label.
 * @param pr The arguments of the call.
 */
function reseatMovedRun(pr: ReseatMovedPr): void {
  const { ctx: context, agents, entry, listedIds, seen } = pr;
  const { name } = runPlace(context, entry);
  if (seen.has(name) || listedIds.has(entry.workspace ?? "")) return;
  seen.add(name);
  const under = agents.flatMap(({ label, workspace, paneless }) => (label === name && workspace !== undefined && paneless !== true ? [workspace] : []));
  if (under.length !== 1) return;
  const [workspace] = under;
  const pane = terminalsOf(context).paneOf(workspace);
  updateEach(context, runMembers(context, entry), (queue, key) => replace(queue, key, (held) => ({ ...held, workspace, pane })));
  log(`${entry.batch ?? entry.ticket.key}: its herdr workspace ${entry.workspace} is gone and ${name} is listed in ${workspace}, so the run now reaches its agent at ${pane}`);
}
