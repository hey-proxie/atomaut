// @ts-check
/**
 * library: what ends a command that runs in a suite slot when the process that started it is signalled (HEY-244). `src/suite-slots/suite-slots.ts` imports it.
 *
 * ON 2026-12-21 A SIGTERM TO A SLOT RUN'S WRAPPER FREED THE SLOT AND ORPHANED THE WORK. The wrapper passed the signal to its command and nothing else, so what the command had started (rstest, lint, typecheck, for
 * `check:changed`) went on running under `systemd --user`, outside the slot limit. The descendants are listed BEFORE the first signal is sent, because an orphan can no longer be found from the command.
 */
import type { ChildProcess } from "node:child_process";

import type { TextWriter } from "./index.types.ts";
import { descendantsOf } from "./suite-slot-record.ts";

/** How long what a signalled run started has to end before it is sent `SIGKILL`: shorter than the ceiling's 30 s, because whoever sent the signal is waiting for the run to end. */
export const SIGNAL_GRACE_MS = 5000;
/** Send `signal` to each of `pids` that is still there; one that cannot be signalled is said on `write`, and the rest are still sent it. */
export function signalEach(pids: number[], signal: NodeJS.Signals, write: TextWriter): void {
  const uniquePids = new Set(pids);
  for (const pid of uniquePids) signalOne(pid, signal, write);
}

/** Send `signal` to `pid`; a failure other than the process being gone is said on `write`. */
function signalOne(pid: number, signal: NodeJS.Signals, write: TextWriter): void {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") write(`suite-slots: could not send ${signal} to pid ${pid}: ${(error as Error).message}\n`);
  }
}

/**
 * What ends the command `child`, and what it started, when this process is signalled. The signal goes to the command and to each of its descendants; what is left gets `SIGKILL` after {@link SIGNAL_GRACE_MS}, or as soon
 * as the command has closed (`finish`). A stopped run is not an overrun, so nothing is written to `overruns.log`.
 */
export class EndOnSignal {
  private sent: NodeJS.Signals | null = null;
  private tree: number[] = [];
  private grace: NodeJS.Timeout | undefined;
  private readonly child: ChildProcess;
  private readonly write: TextWriter;

  /** Ends `child`, and says what it cannot signal on `write`. */
  constructor(child: ChildProcess, write: TextWriter) {
    this.child = child;
    this.write = write;
  }

  /** The first time, send `signal` to the command and to each of its descendants. */
  end(signal: NodeJS.Signals): void {
    if (this.sent !== null || this.child.pid === undefined) return;
    this.sent = signal;
    this.tree = [this.child.pid, ...descendantsOf(this.child.pid)];
    signalEach(this.tree, signal, this.write);
    this.grace = setTimeout(() => this.killNow(), SIGNAL_GRACE_MS);
  }

  /** The command has closed: kill what is left of the tree, and answer the signal that ended the run, or null when none did. */
  finish(): NodeJS.Signals | null {
    clearTimeout(this.grace);
    if (this.sent !== null) this.killNow();
    return this.sent;
  }

  /** Send `SIGKILL` to the tree, and to what each of its members started since. */
  private killNow(): void {
    signalEach([...this.tree, ...this.tree.flatMap((pid) => descendantsOf(pid))], "SIGKILL", this.write);
  }
}
