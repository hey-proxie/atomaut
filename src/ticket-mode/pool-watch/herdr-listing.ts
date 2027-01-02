/** The herdr listings the watch reads: a call that holds no loop and says herdr's refusal on stderr, and the Claude session ids by workspace. */
// @ts-check

import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Listed } from "./run-state.types.ts";
import { correctWorkingStatus } from "./run-stops/working-screens.ts";

/** How long a pass waits for one of herdr's listings, in ms: the cut a synchronous `herdr` call has always had. The wait holds no loop (A11-282). */
export const HERDR_READ_MS = 30_000;

/** What herdr answers for a seat or pane that has ended, which every caller reads as gone and which the journal does not need on every pass. */
const GONE_ANSWERS = ["agent_not_found", "pane_not_found"];

/**
 * A call to herdr that holds no loop (A11-282), saying herdr's own refusal on stderr when it fails, as the synchronous `herdrRun` did: a herdr that is down left its error in the journal on every pass, and the watch that
 * stops on it must not do so in silence. The refusal is still thrown, for the caller that reads it.
 * @param context the pool whose herdr call is made
 */
export const listingRun = (context: Pick<PoolContext, "herdrAsync">) => async (arguments_: string[]): Promise<string> => {
  try {
    return await context.herdrAsync(arguments_, HERDR_READ_MS);
  } catch (error: unknown) {
    reportRefusal(error);
    throw error;
  }
};

/**
 * Writes herdr's refusal to stderr, unless it says that the agent or pane is gone, which the watch says itself.
 * @param error the refusal herdr gave, as thrown
 */
function reportRefusal(error: unknown): void {
  const said = String((error as Error)?.message ?? error).split("\n").slice(1).join(" ").trim() || String((error as Error)?.message ?? error).split("\n", 1)[0];
  if (GONE_ANSWERS.every((answer) => !said.includes(answer))) process.stderr.write(`${said}\n`);
}

/**
 * herdr's two listings of the board's session: its agents, and each run's status by label. The Claude session ids are kept as read. Null when herdr could not be asked.
 * A run herdr calls working whose screen shows a prompt is listed as blocked (`working-screens.ts`).
 * @param context the pool
* @param how whether a quick look asks, which reads fewer screens
 * @param how.quick whether this is a quick look
 */
export async function readListings(context: PoolContext, { quick }: Pick<Listed, "quick">) {
  const { claudeSessions, session } = context;
  const agents = await readAgentsAsync({ run: listingRun(context), ...session });
  if (agents === null) return null;
  const status = new Map(agents.map((agent) => [agent.label, agent.status]));
  const sessionIds = await readSessionIds(context);
  for (const [workspace, id] of sessionIds) claudeSessions.set(workspace, id);
  await correctWorkingStatus(context, status, { quick });
  return { agents, status };
}

/**
 * Claude session ids by workspace id. Keyed by WORKSPACE, not by agent name as `readAgentSessions` is: herdr names an agent only when its
 * `agent start` completes, and a start that a dialog held up past its wait never does (measured 2026-10-13, `name: null` on a running worker).
 * @param context the pool
 */
async function readSessionIds(context: PoolContext): Promise<Map<string, string>> {
  const { settings } = context;
  try {
    return sessionIdsOf(await listingRun(context)(["--session", settings.herdrSession, "agent", "list"]));
  } catch {
    return new Map();
  }
}

function sessionIdsOf(listing: string): Map<string, string> {
  const agents = JSON.parse(listing)?.result?.agents;
  if (!Array.isArray(agents)) return new Map();
  return new Map(agents.filter((a) => a?.workspace_id && a?.agent_session?.value).map((a) => [String(a.workspace_id), String(a.agent_session.value)]));
}
