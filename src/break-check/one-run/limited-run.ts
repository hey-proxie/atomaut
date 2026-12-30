/**
 * One run of a test command held to its own memory and time (HEY-439, the ticket's decision): a fault can make a loop endless, and the process then fills the host's memory in seconds.
 * On Linux it is a systemd scope of its own, which holds its limits even when break-check is killed; a run with no time limit, the unbroken one, is then held for an hour at most. Where no scope can be made, the memory of the process tree and the clock are watched, and nothing holds a run whose watcher is killed.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

import { attemptAsync } from "../../lib/attempt.ts";
import { present } from "../../lib/present.ts";
import type { UnitControl } from "../../ticket-mode/jobserver/index.types.ts";
import { capArguments, scopeEnd } from "../../ticket-mode/jobserver/leased-command/command-cap.ts";
import { YIELDING_PROPERTIES } from "../../ticket-mode/jobserver/leased-command/yielding.ts";
import type { Stop } from "../index.types.ts";
import type { Ended, LimitedEnd, LimitedRun, Limits, OnAbort, ScopedEnd } from "../index/limited-run.types.ts";
import { keptOutput } from "./kept-output.ts";
import { killIfRunning, killTree, treeBytes } from "./process-tree.ts";

const WATCH_MS = 250;
/** The time a scope with no limit of its own is held to, so that none outlives a killed break-check for ever. */
const BACKSTOP_MS = 3_600_000;

/** The exit code of a command that SIGKILL ended. */
const KILLED_EXIT = 137;
const PEAK_REACHED = 0.95;

/** Run the command of `run` inside its limits, in the scope it names or else watched, and say what stopped it, if anything did, and how it ended. */
export async function limitedRun(run: LimitedRun): Promise<LimitedEnd> {
  if (run.signal.aborted) return { stopped: "deadline", code: null, output: "" };
  return run.scope === null ? runWatched(run) : runScoped(run, run.scope);
}

async function runWatched(run: LimitedRun): Promise<LimitedEnd> {
  const child = started(run.command, run);
  const output = keptOutput(child);
  const [ended, stopped] = await Promise.all([exitOf(child), watched(run, child, Date.now())]);
  killIfRunning(-present(child.pid, "the process id of the ended command"));
  return { stopped, code: ended.code, output: await output() };
}

/** Look at `child`, started `since`, until it ends or passes a limit of `run`, and then kill it. A command that could not start has no process to look at: `exitOf` rejects for it. */
async function watched(run: LimitedRun, child: ChildProcess, since: number): Promise<Stop | null> {
  const { pid } = child;
  while (pid !== undefined && child.exitCode === null && child.signalCode === null) {
    const stopped = await overLimit(run, pid, since);
    if (stopped !== null) return killed(pid, stopped);
  }
  return null;
}

async function killed(pid: number, why: Stop): Promise<Stop> {
  await killTree(pid);
  return why;
}

/** Why the tree under `pid`, started `since`, must be ended now by the limits of `run`; else null, after a moment in which it may go on. */
async function overLimit(run: LimitedRun, pid: number, since: number): Promise<Stop | null> {
  if (run.signal.aborted) return "deadline";
  if (run.timeLimitMs !== null && Date.now() - since >= run.timeLimitMs) return "time";
  if ((await treeBytes(pid)) > run.memoryBytes) return "memory";
  await sleep(WATCH_MS);
  return null;
}

async function runScoped(run: LimitedRun, name: string): Promise<LimitedEnd> {
  const { ended, output } = await endOfScoped(run, name);
  const isKilled = ended.code === KILLED_EXIT || ended.signal !== null;
  const stopped = isKilled && !run.signal.aborted ? await scopeStop(run.control, name) : null;
  await clearScope(run.control, name);
  return { stopped: run.signal.aborted ? "deadline" : stopped, code: ended.code, output: await output() };
}

/** How the command of `run` ended in the scope `name`, which an abort kills. */
async function endOfScoped(run: LimitedRun, name: string): Promise<ScopedEnd> {
  const child = started(scopedCommand(run, name), run);
  const output = keptOutput(child);
  const abort = (): void => killScoped(run, name, child);
  run.signal.addEventListener("abort", abort, { once: true });
  return { ended: await exitUnder(run.signal, child, abort), output };
}

/** How `child` ended. The `abort` that waits on `signal` is taken off it then, and also when the command could not start: there is nothing to kill. */
async function exitUnder(signal: AbortSignal, child: ChildProcess, abort: OnAbort): Promise<Ended> {
  try {
    return await exitOf(child);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/** Kill `child`, which started the command of a run, and its scope `name`, through the run's `control`. */
function killScoped({ control }: LimitedRun, name: string, child: ChildProcess): void {
  if (child.pid !== undefined) killIfRunning(-child.pid);
  void killScope(control, name);
}

const scopedCommand = ({ command, memoryBytes, timeLimitMs, quotaPercent, scopeOptions = [] }: LimitedRun, name: string): string[] => {
  const limits = { memoryBytes, timeLimitMs: timeLimitMs ?? BACKSTOP_MS, ...(quotaPercent !== undefined && { quotaPercent }) };
  return ["systemd-run", "--user", "--scope", "--quiet", "--slice-inherit", `--unit=${name}`, ...scopeOptions, ...scopeProperties(limits), "--", ...command];
};

/** The properties that hold a scope to `memoryBytes`, `timeLimitMs` and `quotaPercent`, and have it yield a busy core: a scope whose time ends is killed at once. PURE. */
export const scopeProperties = ({ memoryBytes, timeLimitMs, quotaPercent }: Limits): string[] => [
  ...capArguments(memoryBytes),
  ...YIELDING_PROPERTIES,
  ...(quotaPercent === undefined ? [] : ["-p", `CPUQuota=${quotaPercent}%`]),
  "-p", "KillSignal=SIGKILL",
  ...(timeLimitMs === null ? [] : ["-p", `RuntimeMaxSec=${(timeLimitMs / 1000).toFixed(3)}`]),
];

const started = (command: readonly string[], { cwd, environment, isCaptured }: LimitedRun): ChildProcess =>
  spawn(command[0], command.slice(1), { cwd, env: environment, stdio: isCaptured ? ["ignore", "pipe", "pipe"] : "ignore", detached: true });

/** Settles when `child` exits; a command that cannot start rejects. */
const exitOf = (child: ChildProcess): Promise<Ended> => new Promise((done, failed) => {
  child.once("error", failed);
  child.once("exit", (code, signal) => done({ code, signal }));
});

/** Leave nothing of the scope `name`: kill what is left of it, and have the manager forget it if it is listed as failed, through `control`. */
export async function clearScope(control: UnitControl, name: string): Promise<void> {
  await killScope(control, name);
  await scopeEnd(control, name);
}

/** Kill the scope `name` through `control`, when anything of it is left: a scope that has ended is not there to kill. */
async function killScope(control: UnitControl, name: string): Promise<void> {
  await attemptAsync(() => control.systemctl(["kill", "--signal=SIGKILL", name]));
}

/** Why the scope `name`, whose command was killed, ended: by one of its own limits, or by the host. `control` reads it. */
export async function scopeStop(control: UnitControl, name: string): Promise<Stop> {
  const end = await scopeEnd(control, name);
  if (end?.result === "timeout") return "time";
  return end?.result === "oom-kill" && end.peakBytes >= end.capBytes * PEAK_REACHED ? "memory" : "host";
}
