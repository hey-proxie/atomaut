/** The scratch smoke start: one workspace in herdr's `org` session, a seat started in it, read and closed. */
import { herdrAgentName } from "../../herdr-agents/agent-start.ts";
import { present } from "../../lib/present.ts";
import type { HerdrRunner, SmokeKind, SmokeRaw } from "../index.types.ts";
import { causeOf } from "./cause-words.ts";
import type { CloseWorkspaceOptions, OpenScratchPaneOptions, ScratchWorkspace, StartOutcome, StartScratchOptions } from "./smoke-pane.types.ts";
import { SMOKES } from "./tool-names.ts";

/**
 * One scratch workspace in herdr's `org` session, started the way the org starts a seat, read, and CLOSED on every road.
 * @param herdr runs `herdr` with its arguments and returns its output
 * @param kind the seat kind to smoke-start
 * @param startArguments the arguments the seat is started with
 */
export function smokeScratchPane(herdr: HerdrRunner, kind: SmokeKind, startArguments: string[]): SmokeRaw {
  const { product } = present(SMOKES.find((s) => s.kind === kind), "the smoke of the asked kind");
  const name = herdrAgentName(`smoke-${kind}-${Date.now().toString(36)}`);
  const { scratch, noteWorkspace } = scratchWorkspaceRecorder();
  try {
    return openScratchPane({ herdr, name, product, startArguments, noteWorkspace });
  } catch (error) {
    return { opened: false, why: causeOf(error) };
  } finally {
    if (scratch.workspace !== undefined) closeSmokeWorkspace({ herdr, workspace: scratch.workspace });
  }
}

function scratchWorkspaceRecorder() {
  const scratch: ScratchWorkspace = {};
  const noteWorkspace = (workspace: string | undefined): void => {
    scratch.workspace = workspace;
  };
  return { scratch, noteWorkspace };
}

/**
 * Makes the scratch workspace, starts the seat in its pane and reads the pane. The workspace is handed to `noteWorkspace` as soon as herdr names it, so the caller can close it.
 * @param options the scratch pane to open
 * @param options.herdr runs `herdr` with its arguments and returns its output
 * @param options.name the workspace's label and the agent's name
 * @param options.product the product the seat runs
 * @param options.startArguments the arguments the seat is started with
 * @param options.noteWorkspace receives the workspace's id as soon as herdr names it
 */
function openScratchPane({ herdr, name, product, startArguments, noteWorkspace }: OpenScratchPaneOptions): SmokeRaw {
  const created = JSON.parse(herdr(["--session", "org", "workspace", "create", "--label", name, "--no-focus"]));
  const workspace = created?.result?.workspace?.workspace_id;
  noteWorkspace(workspace);
  const pane = created?.result?.root_pane?.pane_id;
  if (typeof workspace !== "string" || typeof pane !== "string") return { opened: false, why: "herdr's workspace answer names no pane" };
  const start = startScratchAgent({ herdr, name, product, pane, startArguments });
  const screen = readScratchScreen(herdr, name);
  return { opened: true, started: start.started, pane: screen, ...(start.why !== undefined && { why: start.why }) };
}

/**
 * Starts the seat in the scratch pane, and says why when herdr refused.
 * @param options the start to make
 * @param options.herdr runs `herdr` with its arguments and returns its output
 * @param options.name the agent's name
 * @param options.product the product the seat runs
 * @param options.pane the pane to start it in
 * @param options.startArguments the arguments the seat is started with
 */
function startScratchAgent({ herdr, name, product, pane, startArguments }: StartScratchOptions): StartOutcome {
  try {
    herdr(["--session", "org", "agent", "start", name, "--kind", product, "--pane", pane, "--timeout", "90000", "--", ...startArguments]);
    return { started: true };
  } catch (error) {
    return { started: false, why: causeOf(error) };
  }
}

/**
 * The scratch agent's pane as herdr shows it now, or `null` when the pane cannot be read.
 * @param herdr runs `herdr` with its arguments and returns its output
 * @param name the agent's name
 */
function readScratchScreen(herdr: HerdrRunner, name: string): string | null {
  try {
    return herdr(["--session", "org", "agent", "read", name, "--source", "recent", "--lines", "40"]);
  } catch {
    return null;
  }
}

function closeSmokeWorkspace({ herdr, workspace }: CloseWorkspaceOptions): void {
  try {
    herdr(["--session", "org", "workspace", "close", workspace]);
  } catch {
    // reported by the next run's `unknown` seat; nothing to add here
  }
}
