// @ts-check
/**
 * herdr's listing of the board's agents by name, and the workspace and pane it lists a run in.
 */

import type { ListedAgent } from "../../../agents/herdr-agents.ts";
import { readAgentsAsync, rootPaneOf } from "../../../agents/herdr-agents.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../../pool/pool-herdr.ts";
import type { PaneSeat } from "../pool-readopt.types.ts";

/**
 * herdr's listing of the board of `context` by agent name, or null when it cannot be read. Listed without holding the loop (A11-282): each unknown agent it lists is a pane read besides.
 * A run caught `starting` has no workspace on record, but its herdr name is fixed before it opens anything, so one listing by name finds it.
 * @param context the pool whose herdr agents are read
 */
export async function listedByName(context: PoolContext): Promise<ReadonlyMap<string, ListedAgent> | null> {
  const agents = await readAgentsAsync({ run: (arguments_) => context.herdrCall(arguments_, HERDR_CALL_MS), ...context.session });
  return agents === null ? null : new Map(agents.map((agent) => [agent.label, agent]));
}

/** What `listed` holds for a name, when herdr lists it with a pane. */
export const panesIn = (listed: ReadonlyMap<string, ListedAgent>) => (name: string): ListedAgent | undefined => {
  const agent = listed.get(name);
  return agent === undefined || agent.paneless === true ? undefined : agent;
};

/**
 * The workspace herdr lists for a run and its root pane, or null when herdr lists the run with no workspace id (it always gives one, so this is only a listing that cannot be used).
 * @param agent the agent herdr lists
 */
export function seatOf(agent: ListedAgent): PaneSeat | null {
  return agent.workspace === undefined ? null : { workspace: agent.workspace, pane: rootPaneOf(agent.workspace) };
}
