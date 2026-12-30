/**
 * What the atomic reviewer's port asks herdr: the agents it lists in the tickets' session, the visible pane of an agent, the herdr call the gate's functions are retargeted through, and the closing of a workspace.
 */
import type { ListedAgent } from "../../../src/agents/herdr-agents.ts";
import type { ReviewerBoard } from "../../../src/plugins/manifest/reviewer.types.ts";
import type { HerdrCall, UnreadPane, WorkspaceLabel } from "./herdr-reads.types.ts";
import { boardOf } from "./port-context.ts";
import type { Context } from "./port-context.types.ts";

/** The agents herdr lists in the tickets' session, or null when it lists none it can read. `context` is the port's. */
export function listedOf(context: Context): Promise<ListedAgent[] | null> {
  const { session, runAsync } = boardOf(context);
  return boardOf(context).herdr.readAgentsAsync(runAsync, { session });
}

/** The herdr call the gate's functions make: the org's session is retargeted to the tickets' session here, and nothing else about the call changes. `context` is the port's. */
export function herdrOf(context: Context): HerdrCall {
  const { session, runAsync } = boardOf(context);
  return (arguments_) => runAsync(arguments_[0] === "--session" && arguments_[1] === boardOf(context).herdr.ORG_SESSION ? ["--session", session, ...arguments_.slice(2)] : arguments_);
}

/** What herdr shows, through `board`, of the visible pane of the agent `label`, or the `unread` that says why it could not be read. */
export async function readPane(board: ReviewerBoard, label: string): Promise<string | UnreadPane> {
  try {
    return await board.runAsync(["--session", board.session, "agent", "read", board.herdr.agentName(label), "--source", "visible"]);
  } catch (error) {
    return { unread: `${label}'s pane could not be read (${board.herdr.firstLine(error)})` };
  }
}

/** Closes the workspace a label holds in the session, if herdr lists it. `run` is the herdr call, `session` the session, and `label` the label the workspace holds. */
export async function closeWorkspace(run: HerdrCall, session: string, label: string): Promise<void> {
  const workspaces = JSON.parse(await run(["--session", session, "workspace", "list"]))?.result?.workspaces ?? [];
  const id = workspaces.find((w: WorkspaceLabel) => w?.label === label)?.workspace_id;
  if (typeof id === "string") await run(["--session", session, "workspace", "close", id]);
}
