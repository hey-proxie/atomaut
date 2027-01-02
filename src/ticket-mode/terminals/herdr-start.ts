/** Starting a run on herdr: open its workspace, let the caller see to the pane, start Claude in it (HEY-697). */
import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { agentStartArguments } from "../../herdr-agents/agent-start.ts";
import { closedNoteAsync } from "../../herdr-agents/close-workspace.ts";
import { openPaneAsync } from "../../herdr-agents/open-pane.ts";
import { defaultWait, herdrRefusal } from "../pool/pool-herdr.ts";
import type { HerdrFailure, HerdrLaunch } from "./herdr-start.types.ts";
import type { HerdrHost } from "./herdr-terminals.types.ts";
import type { OpenedPane, StartOrder } from "./index.types.ts";

/** herdr waits on Claude's start; a slow one has been measured past 30 s, so a start gets 90. */
const START_TIMEOUT_MS = 90_000;
/** How long a start waits for one of herdr's other calls (the pane, the listing, a close). */
const START_READ_MS = 30_000;
const SHELL_TRY_MS = 500;
const SHELL_TRIES = 30;

/**
 * Open a workspace for `order` and start Claude in it. Throws with herdr's reason, its failure as the cause, after closing anything it opened.
 * @param host whose herdr calls are made
 * @param order the run to start
 */
export async function startOnHerdr(host: HerdrHost, order: StartOrder): Promise<OpenedPane> {
  const opened = await openWorkspace(host, order);
  await order.beforeAgent(opened.pane);
  await launchClaude({ host, order, opened });
  return { workspace: opened.workspace, pane: opened.pane };
}

const readRun = (host: HerdrHost) => (arguments_: string[]): Promise<string> => host.herdrCall(arguments_, START_READ_MS);

const sessionOf = (host: HerdrHost) => ({ session: host.settings.herdrSession });

async function openWorkspace(host: HerdrHost, { name, env, folder }: StartOrder): Promise<OpenedPane> {
  const opened = await openPaneAsync(readRun(host), name, { env, cwd: folder, ...sessionOf(host), tmpBase: host.runTmpBase, ...(host.memory !== undefined && { memory: host.memory }) });
  if ("refusal" in opened) throw new Error(opened.refusal, { cause: opened.cause });
  return opened;
}

/** Start the Claude of `launch` in its pane. */
async function launchClaude(launch: HerdrLaunch): Promise<void> {
  const { host, order, opened } = launch;
  const { name, agentArguments } = order;
  try {
    await startOnceShellReady(host, agentStartArguments(name, "claude", { pane: opened.pane, agentTail: [...agentArguments], ...sessionOf(host) }));
  } catch (error) {
    await refuseUnlessUp(launch, error);
  }
}

/** A start can outlast its time limit and still succeed, so the listing is asked before the `error` of the `launch` is called a failure. */
async function refuseUnlessUp(launch: HerdrLaunch, error: unknown): Promise<void> {
  const { host, order, opened } = launch;
  const agents = await readAgentsAsync({ run: readRun(host), ...sessionOf(host) });
  const listed = agents?.find((agent) => agent.label === order.name);
  if (listed !== undefined && listed.status !== "unknown") return;
  const closed = await closedNoteAsync(readRun(host), opened.workspace, sessionOf(host));
  throw new Error(`herdr could not start Claude for ${order.what} (${herdrRefusal(error)})${closed}`, { cause: error });
}

/** herdr refuses the start `arguments_` until the new pane's shell is at its prompt (`agent_pane_busy`), which takes longer on a loaded `host`. */
async function startOnceShellReady(host: HerdrHost, arguments_: string[]): Promise<void> {
  const start = host.herdrAsync ?? host.herdrCall;
  for (let attempt = 1; ; attempt++) {
    try {
      await start(arguments_, START_TIMEOUT_MS);
      return;
    } catch (error) {
      await waitForShell(host, error, attempt);
    }
  }
}

/** Wait before the next try of `host`, or throw the `error` of try number `attempt` when no other try can help. */
async function waitForShell(host: HerdrHost, error: unknown, attempt: number): Promise<void> {
  if (!isPaneShellNotReady(error) || attempt >= SHELL_TRIES) throw error;
  await (host.wait ?? defaultWait)(SHELL_TRY_MS);
}

/**
 * Did herdr refuse because the pane's shell is not ready yet? PURE.
 * @param error the error herdr's call threw
 */
export function isPaneShellNotReady(error: unknown): boolean {
  const stderr = (error as HerdrFailure | null)?.stderr;
  return (typeof stderr === "string" || Buffer.isBuffer(stderr)) && String(stderr).includes('"agent_pane_busy"');
}
