/**
 * What `collector-restart.host.test.ts` starts: runs of the Vector binary `ATOMAUT_VECTOR_BIN` names, each in a process group of its own, and `logger`.
 * @module
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";

export const binary = process.env.ATOMAUT_VECTOR_BIN;

const children: ChildProcess[] = [];

/** Vector with each file of `configs`, whose input is piped. */
export function vector(configs: readonly string[]): ChildProcess {
  const environment = { ...process.env, VECTOR_LOG: "warn" };
  const child = spawn(binary ?? "", configs.flatMap((config) => ["--config", config]), { detached: true, stdio: ["pipe", "ignore", "ignore"], env: environment });
  children.push(child);
  return child;
}

/** Sends `signal` to `child` and to what it started, as systemd does with a unit's processes, and waits until it has ended. */
export async function end(child: ChildProcess, signal: NodeJS.Signals): Promise<void> {
  const ended = new Promise((done) => { child.once("exit", done); });
  signalGroup(child, signal);
  await ended;
}

/** Ends every Vector started here. */
export function stopAll(): void {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) signalGroup(child, "SIGKILL");
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  process.kill(-(child.pid as number), signal);
}

/** Writes each of `lines` to this host's journal under `tag`. */
export function writeToJournal(tag: string, lines: readonly string[]): void {
  execFileSync("logger", ["-t", tag], { input: `${lines.join("\n")}\n` });
}
