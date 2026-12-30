/**
 * WHICH SLOTS A WAITING RUN TRIES (HEY-506). Trying a slot starts programs, and a run that waits on a full host must not start them at every look. So a slot that `/proc/locks`
 * shows held is left alone. A sandbox with a pid namespace of its own, as a reviewer has, is shown none of those locks: there, a slot found held gets one `flock` that waits on
 * its lock and starts nothing, and the slot is tried again once that has ended.
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";

import type { LooksOptions, Take } from "./suite-slot-looks.types.ts";
import { hasLockFile, isSlotLocked } from "./suite-slot-record.ts";
import { lockFileOf } from "./suite-slot-record/slot-folder.ts";

/** The shell becomes the `flock`, `$0`, which waits for the lock of `$1` and runs nothing of its own after it. */
const WAIT_SCRIPT = 'exec "$0" --no-fork "$1" true';

/** The looks of one run's wait, at the slots of one folder. */
export class SlotLooks {
  readonly #options: LooksOptions;
  readonly #waiters = new Map<number, ChildProcess>();

  constructor(options: LooksOptions) {
    this.#options = options;
  }

  /**
   * What `take` answers for slot `index`, or null with nothing started while the slot is known to be held.
   * @param index the slot's number
   * @param take tries the slot: null when another process holds it
   */
  async attempt<Taken>(index: number, take: Take<Taken>): Promise<Taken | null> {
    if (this.#isKnownHeld(index)) return null;
    const taken = await take();
    if (taken === null) this.#waitOn(index);
    return taken;
  }

  /** Whether one of the `slots` is not known to be held. It starts no program. */
  mayBeFree(slots: number): boolean {
    return Array.from({ length: slots }, (_, index) => index).some((index) => !this.#isKnownHeld(index));
  }

  /** End what still waits on a lock: this run no longer waits for a slot. */
  stop(): void {
    for (const waiter of this.#waiters.values()) waiter.kill("SIGKILL");
    this.#waiters.clear();
  }

  #isKnownHeld(index: number): boolean {
    const { directory, isShownHeld = isSlotLocked } = this.#options;
    const waiter = this.#waiters.get(index);
    return isShownHeld(directory, index) || (waiter !== undefined && isRunning(waiter));
  }

  /** One `flock` that ends when the lock of slot `index`, if it has a lock file, is free. Its `--no-fork` makes it the only process, so that ending it leaves none behind. */
  #waitOn(index: number): void {
    const { directory, flock } = this.#options;
    if (!hasLockFile(directory, index)) return;
    const waiter = spawn("/bin/sh", ["-c", WAIT_SCRIPT, flock, lockFileOf(directory, index)], { stdio: "ignore" });
    waiter.on("error", () => {});
    waiter.unref();
    this.#waiters.set(index, waiter);
  }
}

/** Whether `child` started and has not ended. */
const isRunning = (child: ChildProcess): boolean => child.pid !== undefined && child.exitCode === null && child.signalCode === null;
