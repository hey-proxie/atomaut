/** The listings the watch reads: each run's agent and status, and the Claude session ids by workspace. */
// @ts-check

import type { PoolContext } from "../pool/pool-context.types.ts";
import { terminalsOf } from "../terminals/terminals-of.ts";
import type { Listed } from "./run-state.types.ts";
import { correctWorkingStatus } from "./run-stops/working-screens.ts";

export { HERDR_READ_MS } from "../terminals/herdr-listings.ts";

/**
 * herdr's two listings of the board's session: its agents, and each run's status by label. The Claude session ids are kept as read. Null when herdr could not be asked.
 * A run herdr calls working whose screen shows a prompt is listed as blocked (`working-screens.ts`).
 * @param context the pool
* @param how whether a quick look asks, which reads fewer screens
 * @param how.quick whether this is a quick look
 */
export async function readListings(context: PoolContext, { quick }: Pick<Listed, "quick">) {
  const { claudeSessions } = context;
  const terminals = terminalsOf(context);
  const agents = await terminals.list({ watch: true });
  if (agents === null) return null;
  const status = new Map(agents.map((agent) => [agent.label, agent.status]));
  const sessionIds = await terminals.sessions();
  for (const [workspace, id] of sessionIds) claudeSessions.set(workspace, id);
  await correctWorkingStatus(context, status, { quick });
  return { agents, status };
}
