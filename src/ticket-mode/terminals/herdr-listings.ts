/** herdr's listings of the board's session, and the pane ids it names (HEY-697). */
import { readAgentsAsync, rootPaneOf } from "../../agents/herdr-agents.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { paneIdsOf } from "../run-scope/herdr-answers.ts";
import type { ListedSeatAgent, ListedWorkspace } from "./herdr-listings.types.ts";
import type { HerdrHost } from "./herdr-terminals.types.ts";
import type { ListedAgent, ListOptions, Occupant, Terminals } from "./index.types.ts";

/** How long a pass waits for one of herdr's listings, in ms: the cut a synchronous `herdr` call has always had. The wait holds no loop (A11-282). */
export const HERDR_READ_MS = 30_000;

/** What herdr answers for a seat or pane that has ended, which every caller reads as gone and which the journal does not need on every pass. */
const GONE_ANSWERS = ["agent_not_found", "pane_not_found"];

/**
 * A call to herdr that holds no loop (A11-282), saying herdr's own refusal on stderr when it fails, as the synchronous `herdrRun` did: a herdr that is down left its error in the journal on every pass, and the watch that
 * stops on it must not do so in silence. The refusal is still thrown, for the caller that reads it.
 * @param context whose herdr call is made
 */
const listingRun = (context: Pick<HerdrHost, "herdrAsync" | "herdrCall">) => async (arguments_: string[]): Promise<string> => {
  try {
    return await (context.herdrAsync ?? context.herdrCall)(arguments_, HERDR_READ_MS);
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
 * The listing operations of herdr's implementation.
 * @param host whose herdr calls are made
 */
export function herdrListings(host: HerdrHost): Pick<Terminals, "list" | "sessions" | "occupants" | "panes" | "paneOf"> {
  return {
    list: (options) => listAgents(host, options),
    sessions: () => sessionIds(host),
    occupants: () => occupants(host),
    panes: async () => paneIdsOf(await call(host, "pane", "list")),
    paneOf: rootPaneOf,
  };
}

const call = (host: HerdrHost, ...verb: string[]): Promise<string> => host.herdrCall(["--session", host.settings.herdrSession, ...verb], HERDR_CALL_MS);

function listAgents(host: HerdrHost, { watch = false, say }: ListOptions = {}): Promise<ListedAgent[] | null> {
  const run = watch ? listingRun(host) : (arguments_: string[]) => host.herdrCall(arguments_, HERDR_CALL_MS);
  return readAgentsAsync({ run, session: host.settings.herdrSession, ...(say !== undefined && { say }) });
}

/** The session ids `host` lists, keyed by workspace, not by agent name: herdr names an agent only when its `agent start` completes, and one a dialog held up past its wait never does. */
async function sessionIds(host: HerdrHost): Promise<ReadonlyMap<string, string>> {
  try {
    return sessionIdsOf(await listingRun(host)(["--session", host.settings.herdrSession, "agent", "list"]));
  } catch {
    return new Map();
  }
}

function sessionIdsOf(listing: string): Map<string, string> {
  const agents = JSON.parse(listing)?.result?.agents;
  if (!Array.isArray(agents)) return new Map();
  return new Map(agents.filter((a) => a?.workspace_id && a?.agent_session?.value).map((a) => [String(a.workspace_id), String(a.agent_session.value)]));
}

async function occupants(host: HerdrHost): Promise<Occupant[] | null> {
  try {
    return await listOccupants(host);
  } catch {
    return null;
  }
}

/** The workspaces and agents `host` lists, or null when either answer is not a list. */
async function listOccupants(host: HerdrHost): Promise<Occupant[] | null> {
  const workspaces = JSON.parse(await call(host, "workspace", "list"))?.result?.workspaces;
  const agents = JSON.parse(await call(host, "agent", "list"))?.result?.agents;
  if (!Array.isArray(workspaces) || !Array.isArray(agents)) return null;
  const known = new Map<string, Occupant>(workspaces.filter((w) => typeof w?.workspace_id === "string").map((w) => [String(w.workspace_id), occupantOfWorkspace(w)]));
  const named = agents.filter((a) => typeof a?.workspace_id === "string");
  for (const agent of named) mergeAgent(known, agent);
  return known.values().toArray();
}

const occupantOfWorkspace = (w: ListedWorkspace): Occupant =>
  ({ workspace: String(w.workspace_id), label: String(w.label ?? ""), name: null, session: null, status: String(w.agent_status ?? "unknown") });

/** Merge `agent` into `known`: its name and session over its workspace's, and the workspace's label and status where it names none. */
function mergeAgent(known: Map<string, Occupant>, agent: ListedSeatAgent): void {
  const workspace = String(agent.workspace_id);
  const before = known.get(workspace);
  known.set(workspace, { workspace, label: before?.label ?? "", name: typeof agent.name === "string" ? agent.name : null,
    session: typeof agent.agent_session?.value === "string" ? agent.agent_session.value : null, status: String(agent.agent_status ?? before?.status ?? "unknown") });
}
