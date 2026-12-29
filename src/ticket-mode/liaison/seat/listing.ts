/** module: whether a liaison workspace has an agent in it, by herdr's listing and, where that says `unknown`, its `agent list` */
import type { ListedAgent } from "../../../agents/herdr-agents.ts";
import type { AgentListAnswer, AgentListRow, ListingAsk } from "../seat.types.ts";

/**
 * Whether a liaison is running, or null when that cannot be told. A workspace whose pane herdr no longer has is ended. One listed in any status but `unknown` has an agent in it. One that reads `unknown` is a
 * workspace with no agent, or an agent herdr cannot classify: `agent list` says which.
 * @param herdr how herdr is asked, and in which session
 * @param seat the workspaces herdr lists with the seat's label
 */
export async function livenessOf(herdr: ListingAsk, seat: readonly ListedAgent[]): Promise<boolean | null> {
  const standing = seat.filter((agent) => agent.paneless !== true);
  if (standing.some((agent) => agent.status !== "unknown")) return true;
  if (standing.length === 0) return false;
  const housed = await housedNow(herdr);
  return housed === null ? null : standing.some(({ workspace }) => workspace !== undefined && housed.has(workspace));
}

/** The workspaces `herdr agent list`, asked through `call` in `session`, shows an agent in; null when herdr cannot be asked or does not answer a list. */
async function housedNow({ call, session }: ListingAsk): Promise<Set<string> | null> {
  try {
    return housedWorkspaces(JSON.parse(await call(["--session", session, "agent", "list"])));
  } catch {
    return null;
  }
}

/** The workspaces `answer`, herdr's `agent list`, shows an agent in, by the workspace id or the id its pane `<workspace>:<pane>` carries; null when it is not a list. */
export function housedWorkspaces(answer: unknown): Set<string> | null {
  const agents = (answer as AgentListAnswer | null)?.result?.agents;
  return Array.isArray(agents) ? new Set(agents.flatMap(workspaceIdsOf)) : null;
}

/**
 * The ids of the workspace one row of `agent list` names, by its `workspace_id` and by its pane.
 * @param agent one row of the list
 */
function workspaceIdsOf(agent: AgentListRow | null): string[] {
  const ids = [agent?.workspace_id, String(agent?.pane_id ?? "").split(":", 1)[0]];
  return ids.filter((id): id is string => typeof id === "string" && id !== "");
}
