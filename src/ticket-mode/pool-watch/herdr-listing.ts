/** The herdr listings the watch reads: a call that holds no loop and says herdr's refusal on stderr, and the Claude session ids by workspace. */
// @ts-check

import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** How long a pass waits for one of herdr's listings, in ms: the cut a synchronous `herdr` call has always had. The wait holds no loop (A11-282). */
export const HERDR_READ_MS = 30_000;

/** What herdr answers for a seat or pane that has ended, which every caller reads as gone and which the journal does not need on every pass. */
const GONE_ANSWERS = ["agent_not_found", "pane_not_found"];

/**
 * A call to herdr that holds no loop (A11-282), saying herdr's own refusal on stderr when it fails, as the synchronous `herdrRun` did: a herdr that is down left its error in the journal on every pass, and the watch that
 * stops on it must not do so in silence. The refusal is still thrown, for the caller that reads it.
 * @param ctx the pool whose herdr call is made
 */
export const listingRun = (ctx: PoolContext) => (args: string[]): Promise<string> => ctx.herdrAsync(args, HERDR_READ_MS).catch((err: unknown) => {
  const said = String((err as Error)?.message ?? err).split("\n").slice(1).join(" ").trim() || String((err as Error)?.message ?? err).split("\n")[0];
  if (!GONE_ANSWERS.some((answer) => said.includes(answer))) process.stderr.write(`${said}\n`);
  throw err;
});

/**
 * herdr's two listings of the board's session: its agents, and each run's status by label. The Claude session ids are kept as read. Null when herdr could not be asked.
 * @param ctx the pool
 */
export async function readListings(ctx: PoolContext) {
  const { claudeSessions, session } = ctx;
  const agents = await readAgentsAsync(listingRun(ctx), session);
  if (agents === null) return null;
  const status = new Map(agents.map((agent) => [agent.label, agent.status]));
  for (const [workspace, id] of await readSessionIds(ctx)) claudeSessions.set(workspace, id);
  return { agents, status };
}

/**
 * Claude session ids by workspace id. Keyed by WORKSPACE, not by agent name as `readAgentSessions` is: herdr names an agent only when its
 * `agent start` completes, and a start that a dialog held up past its wait never does (measured 2026-10-13, `name: null` on a running worker).
 * @param ctx the pool
 */
async function readSessionIds(ctx: PoolContext): Promise<Map<string, string>> {
  const { settings } = ctx;
  try {
    return sessionIdsOf(await listingRun(ctx)(["--session", settings.herdrSession, "agent", "list"]));
  } catch {
    return new Map();
  }
}

function sessionIdsOf(listing: string): Map<string, string> {
  const agents = JSON.parse(listing)?.result?.agents;
  if (!Array.isArray(agents)) return new Map();
  return new Map(agents.filter((a) => a?.workspace_id && a?.agent_session?.value).map((a) => [String(a.workspace_id), String(a.agent_session.value)]));
}
