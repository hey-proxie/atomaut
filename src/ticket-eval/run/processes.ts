/**
 * Starts a program of a run in a process group of its own. The group is recorded before the program begins, and it is ended with everything it left when the program ends, runs out of time or
 * the run is cancelled.
 */
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";

import { processStart } from "../../messaging/listen/listener-lock.ts";
import type { CancelHandler, Closed, GroupRecorder, Launch, Launcher, Output, Ran } from "./run.types.ts";

/** Waits for a line, sent once the group is recorded. A run that dies first closes the pipe, and nothing starts. */
const GATE = 'read -r go || exit 125; exec "$@" < /dev/null';
/** The most of a program's output that is kept, from its end: a builder that prints without end must not fill the memory. */
const KEPT_CHARACTERS = 4 * 1024 * 1024;

/**
 * The launcher of one run.
 * @param record writes down a group that is about to run
 * @param cancelled aborted when the run is cancelled
 */
export function launcher(record: GroupRecorder, cancelled: AbortSignal): Launcher {
  return (launch) => {
    const child = startGated(launch);
    const ran = watch(child, launch.timeoutMs, cancelled);
    record({ pgid: child.pid as number, start: processStart(child.pid as number) });
    release(child, cancelled);
    return ran;
  };
}

/** The `program` with its `args`, started in `cwd` with `env`, in a group of its own and waiting at the gate. */
function startGated({ program, args, cwd, env }: Launch): ChildProcessWithoutNullStreams {
  return spawn("/bin/sh", ["-c", GATE, "gate", program, ...args], { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
}

/** Lets the program of `child` begin, unless the run was `cancelled` meanwhile. */
function release(child: ChildProcessWithoutNullStreams, cancelled: AbortSignal): void {
  if (cancelled.aborted) endGroup(child.pid as number);
  child.stdin.on("error", () => {});
  child.stdin.end("go\n");
}

/** How `child` ends: its group is ended after `timeoutMs`, when the run is `cancelled`, and when its leader has ended. */
function watch(child: ChildProcessWithoutNullStreams, timeoutMs: number, cancelled: AbortSignal): Promise<Ran> {
  const output = outputOf(child);
  const deadline = deadlineOf(child, timeoutMs, cancelled);
  return ending(child, () => ({ isTimedOut: deadline.stop(), ...output }));
}

/** Ends the group of `child` after `timeoutMs`, when the run is `cancelled` and when its leader has ended. `stop` answers whether the time ran out. */
function deadlineOf(child: ChildProcessWithoutNullStreams, timeoutMs: number, cancelled: AbortSignal) {
  const end = () => endGroup(child.pid as number);
  let isTimedOut = false;
  const timer = setTimeout(() => { isTimedOut = true; end(); }, timeoutMs);
  endWith(child, cancelled, end);
  return {
    stop(): boolean {
      clearTimeout(timer);
      return isTimedOut;
    },
  };
}

/** Calls `end` when the run is `cancelled`, and when the leader of `child` has ended. */
function endWith(child: ChildProcessWithoutNullStreams, cancelled: AbortSignal, end: CancelHandler): void {
  cancelled.addEventListener("abort", end, { once: true });
  child.on("exit", () => {
    cancelled.removeEventListener("abort", end);
    end();
  });
}

/** Resolves once `child` has closed its output, with what `closed` answers. */
function ending(child: ChildProcessWithoutNullStreams, closed: Closed): Promise<Ran> {
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, ...closed() }));
  });
}

/** What `child` prints, filled as it comes. */
function outputOf(child: ChildProcessWithoutNullStreams): Output {
  const output = { stdout: "", stderr: "" };
  for (const name of ["stdout", "stderr"] as const) {
    child[name].setEncoding("utf8").on("data", (text: string) => { output[name] = (output[name] + text).slice(-KEPT_CHARACTERS); });
  }
  return output;
}

/** Ends every process of the group `pgid`. A group that is gone is no error. */
export function endGroup(pgid: number): void {
  try {
    process.kill(-pgid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}
