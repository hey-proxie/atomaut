/**
 * rstest setupFile of the slow-core check (HEY-441): a program the TEST'S OWN PROCESS ends is sent its signal `LATE_MS` later than asked, as a busy machine would.
 * The program still gets the same signal. Only a signal that ends a program is late: signal 0 only asks whether a process lives, and the others drive a program that goes on. A signal to this process, the error for a process that is gone and `spawnSync` with its kind are as they were.
 * The programs under test do not load this. The real `child_process` is reached through `createRequire`, because rstest gives a bundled `import` a copy.
 */
import { createRequire } from "node:module";
import type { ChildProcess } from "node:child_process";
import type { Send } from "./late-end-setup.types.ts";

export const LATE_MS = 1000;

/** Taken before a test can fake the timers. */
const later = globalThis.setTimeout;
const childProcess = createRequire(import.meta.url)("node:child_process") as typeof import("node:child_process");

/** The signals asked for and not yet sent; a process that exits first sends them on its way out, so that no program is left running. */
const pending = new Set<Send>();

const PATCHED = Symbol.for("atomaut.slow-core.late-end");

/** `undefined` is `kill()`, which sends SIGTERM. */
const ENDING: ReadonlySet<NodeJS.Signals | number | undefined> = new Set([undefined, "SIGTERM", "SIGKILL", "SIGINT", "SIGQUIT", 15, 9, 2, 3]);

const isOver = (child: ChildProcess): boolean => child.pid === undefined || child.exitCode !== null || child.signalCode !== null;

/** Once in a process: this file is loaded again by a test that imports it, and a second patch would send a signal two seconds late. */
function patchOnce(): void {
  const marked = globalThis as unknown as Record<typeof PATCHED, true | undefined>;
  if (marked[PATCHED] === true) return;
  marked[PATCHED] = true;
  patch();
}

function patch(): void {
  lateChildKill();
  lateProcessKill();
  process.on("exit", sendPending);
}

function lateChildKill(): void {
  const prototype = childProcess.ChildProcess.prototype;
  const kill = prototype.kill;
  prototype.kill = function (this: ChildProcess, signal?: NodeJS.Signals | number): boolean {
    if (!ENDING.has(signal) || isOver(this)) return kill.call(this, signal);
    sendLate(() => kill.call(this, signal));
    Object.assign(this, { killed: true });
    return true;
  };
}

function lateProcessKill(): void {
  const kill = process.kill.bind(process);
  process.kill = (pid: number, signal?: NodeJS.Signals | number): true => {
    if (!ENDING.has(signal) || pid === process.pid) return kill(pid, signal);
    kill(pid, 0);
    sendLate(() => kill(pid, signal));
    return true;
  };
}

function sendLate(send: Send): void {
  const once = (): void => {
    if (pending.delete(once)) sendIfAlive(send);
  };
  pending.add(once);
  later(once, LATE_MS);
}

function sendIfAlive(send: Send): void {
  try {
    send();
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // the program ended by itself in the meantime
  }
}

function sendPending(): void {
  for (const send of pending) send();
}

patchOnce();
