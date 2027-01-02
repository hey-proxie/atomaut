/**
 * Starting a run on hc (HEY-698). The program hc starts waits at a shut gate until the board has seen to the terminal, so nothing is launched by a start
 * that fails before the gate opens, and none twice: `terminal.run` is never asked again.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import type { OpenedPane, StartOrder } from "../../index.types.ts";
import { TerminalUnansweredError } from "../../unanswered.ts";
import { terminalOf } from "../client/guards.ts";
import type { HcTerminal } from "../client/index.types.ts";
import { assertStartable } from "../client/startable.ts";
import { killTerminal, listTerminals, removeTerminal } from "./asks.ts";
import { exportLines } from "./export-lines.ts";
import { LABEL, runIdOf } from "./ids.ts";
import type { Core, Launch, RunTerminal } from "./index.types.ts";
import { forgetTurn, writeFreshTurn } from "./turns.ts";

const GATE_SCRIPT = fileURLToPath(new URL("gate.sh", import.meta.url));
const SIZE = { cols: 200, rows: 50 };
const ONLY_OWNER = 0o600;

/**
 * Open a terminal and start Claude in it. Throws with the reason, after closing what it opened.
 * @param core the board's core
 * @param order the run to start
 */
export async function startOnCore(core: Core, order: StartOrder): Promise<OpenedPane> {
  const launch: Launch = { core, order, mark: randomUUID(), gate: path.join(core.host.runFolder(order.name), `gate-${randomUUID()}`) };
  try {
    return await launched(launch);
  } catch (error) {
    throw startFailure(order, error as Error);
  }
}

/** What a start of `order` that failed with `error` rejects with: unanswered stays unanswered. */
function startFailure(order: StartOrder, error: Error): Error {
  const why = `could not start Claude for ${order.what} (${error.message})`;
  return error instanceof TerminalUnansweredError ? new TerminalUnansweredError(why, { cause: error }) : new Error(why, { cause: error });
}

async function launched(launch: Launch): Promise<OpenedPane> {
  const { core } = launch;
  assertStartable(await core.client.hello(), core.host.socket);
  const terminal = await openTerminal(launch);
  const pane = runIdOf(terminal);
  await admit(launch, terminal, pane);
  return { workspace: pane, pane };
}

/** Let the caller see to `pane`, then open the gate; on any failure the `terminal` of the `launch` is ended. */
async function admit(launch: Launch, terminal: RunTerminal, pane: string): Promise<void> {
  try {
    await seeThenOpen(launch, pane);
  } catch (error) {
    await undo(launch, terminal);
    throw error;
  }
}

/** Take the `gate` away and end the `terminal` on `core`. The gate goes first: while ending takes its time, the script must find nothing to take. */
async function undo({ core, gate }: Launch, terminal: HcTerminal): Promise<void> {
  for (const file of [gate, unfinishedGate(gate)]) rmSync(file, { force: true });
  await discard(core, terminal);
}

const unfinishedGate = (gate: string): string => `${gate}.new`;

async function seeThenOpen(launch: Launch, pane: string): Promise<void> {
  const { core, order } = launch;
  forgetTurn(core.host.stateFolder, order.name);
  await order.beforeAgent(pane);
  writeFreshTurn(core, order.name);
  await openGate(launch);
}

async function openTerminal(launch: Launch): Promise<RunTerminal> {
  const terminal = await runOnce(launch);
  if (typeof terminal.pid === "number" && terminal.state === "live") return { ...terminal, pid: terminal.pid };
  await discard(launch.core, terminal);
  throw new Error(`hc's terminal ${terminal.address} has no live process`);
}

async function runOnce(launch: Launch): Promise<HcTerminal> {
  const { core, order, gate } = launch;
  const argv = ["/usr/bin/env", "-i", "/bin/sh", GATE_SCRIPT, gate, "claude", ...order.agentArguments];
  try {
    return terminalOf("terminal.run", await core.client.call("terminal.run", { argv, cwd: order.folder, labels: labelsOf(launch), size: SIZE, no_parent: true }));
  } catch (error) {
    if (!(error instanceof TerminalUnansweredError)) throw error;
    return theOneStarted(launch, error);
  }
}

/** A lost answer is looked up by the `launch`'s own label: the one terminal that has it goes on, and otherwise `lost` is thrown. */
async function theOneStarted(launch: Launch, lost: Error): Promise<HcTerminal> {
  const found = await listTerminals(launch.core.client, labelsOf(launch));
  if (found.length !== 1) throw lost;
  return found[0] as HcTerminal;
}

/** The labels of one launch's own terminal: the board of `core`, the run of `order` and the `mark` of this start. */
const labelsOf = ({ core, order, mark }: Launch): Record<string, string> => ({ [LABEL.board]: core.board, [LABEL.start]: mark, [LABEL.run]: order.name });

/** Write the environment of `order` to the `gate` file in one step, and wait until the script on `core` has taken it. */
async function openGate({ core, order, gate }: Launch): Promise<void> {
  mkdirSync(path.dirname(gate), { recursive: true });
  const unfinished = unfinishedGate(gate);
  writeFileSync(unfinished, exportLines(core.host.environment, order.env), { mode: ONLY_OWNER, flag: "wx" });
  renameSync(unfinished, gate);
  await untilTaken(core, gate);
}

async function untilTaken({ now, waits }: Core, gate: string): Promise<void> {
  const deadline = now() + waits.gateMs;
  while (existsSync(gate)) {
    if (now() > deadline) throw new Error(`the program did not take its environment in ${waits.gateMs} ms`);
    await sleep(waits.lookMs);
  }
}

/** End and forget the terminal at `address`, which this start opened on `core`. The start's own failure is the one to report: a script left at a shut gate ends by itself. */
async function discard(core: Core, { address }: HcTerminal): Promise<void> {
  try {
    await killTerminal(core.client, address);
    await removeTerminal(core.client, address);
  } catch {
    process.stderr.write(`hc's terminal ${address} could not be ended\n`);
  }
}
