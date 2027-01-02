/** herdr's listings of the board's session, and the pane ids it names (HEY-697). */
import { readAgentsAsync, rootPaneOf } from "../../agents/herdr-agents.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import type { ListedSeatAgent, ListedWorkspace } from "../pool-start/pool-sessions.types.ts";
import { listingRun } from "../pool-watch/herdr-listing.ts";
import { paneIdsOf } from "../run-scope/herdr-answers.ts";
import type { HerdrHost } from "./herdr-terminals.types.ts";
import type { ListedAgent, ListOptions, Occupant, Terminals } from "./index.types.ts";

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

/** The listing of the watch runs over the seam of `host` that `agent start` takes. */
const watchRun = (host: HerdrHost) => listingRun({ herdrAsync: host.herdrAsync ?? host.herdrCall });

function listAgents(host: HerdrHost, { watch = false, say }: ListOptions = {}): Promise<ListedAgent[] | null> {
  const run = watch ? watchRun(host) : (arguments_: string[]) => host.herdrCall(arguments_, HERDR_CALL_MS);
  return readAgentsAsync({ run, session: host.settings.herdrSession, ...(say !== undefined && { say }) });
}

/** The session ids `host` lists, keyed by workspace, not by agent name: herdr names an agent only when its `agent start` completes, and one a dialog held up past its wait never does. */
async function sessionIds(host: HerdrHost): Promise<ReadonlyMap<string, string>> {
  try {
    return sessionIdsOf(await watchRun(host)(["--session", host.settings.herdrSession, "agent", "list"]));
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
