// @ts-check
/**
 * The holders of the host's suite slots that have no lease (HEY-546), which `atomaut budget` names: the board can give such a run no more cores than it has.
 *
 * A HOLDER HAS A LEASE when its process was started inside a `budget run` that is still alive, which `ATOMAUT_BUDGET_RUN` in `/proc/<pid>/environ` says. It is read on the caller's machine, so it is said while the board
 * is away too. A process that cannot be read is said to be unread: a guess would accuse a run that has a lease.
 *
 * AN EMPTY `environ` IS NOT YET THAT (HEY-547): a live process reads empty while it replaces its program (`execve`), which a holder does as it starts its command.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { RUN_ENV } from "../ticket-mode/jobserver/budget-arguments.ts";
import { holdersIn, SLOT_COUNT, startTimeOf } from "./suite-slot-record.ts";
import type { Holder } from "./suite-slot-record.types.ts";
import { span } from "./suite-slot-wait-report.ts";
import type { HolderProc, ProcessCheck, UnleasedHolder } from "./unleased-holders.types.ts";

/**
 * How many times a live holder's empty `environ` is read, and how long between two reads: about a second in all. The empty spell of an `execve` is under a millisecond on a calm host; the rest is room for a holder at
 * `nice` 15 that a busy host sets aside in the middle of one.
 */
const ENVIRON_READS = 200;
const ENVIRON_PAUSE_MS = 5;

/** The live `/proc`. The pause blocks the thread: the one caller of the live one is the `atomaut budget` command, which has nothing else to do meanwhile. */
const LIVE_PROC: HolderProc = {
  directory: "/proc",
  pause: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, ms); },
};

/** Each holder of a slot in `directory` that has no lease, or whose process cannot be read, at the time `now`. */
export function unleasedHoldersIn(directory: string, now: number): UnleasedHolder[] {
  return holdersIn(directory, SLOT_COUNT).flatMap((holder) => unleasedHolder(holder, now));
}

/** The holder of `slot`, labelled `label`, whose process `pid` under `proc` took it at `since`, as one with no lease at `now`, or as unread; nothing for one that has a lease. */
export function unleasedHolder({ slot, pid, since, label }: Holder, now: number, proc: HolderProc = LIVE_PROC): UnleasedHolder[] {
  const found = { slot, label, heldMs: since === null ? null : now - since };
  const environ = pid === null ? "" : environOf(pid, proc);
  if (environ === "") return [{ ...found, isUnread: true }];
  return isInLiveBudgetRun(environ, proc.directory) ? [] : [found];
}

/**
 * The `environ` of process `pid` under `proc`, read again while it is empty and the process is still the one first looked at; empty for one that cannot be read. A pid can be given to another process during a pause,
 * so what is read after one counts only with the same start time.
 */
function environOf(pid: number, proc: HolderProc): string {
  const file = join(proc.directory, String(pid), "environ");
  const startTime = startTimeOf(pid, proc.directory);
  const isSameProcess = (): boolean => startTime !== null && startTimeOf(pid, proc.directory) === startTime;
  let environ = readOrNull(file);
  for (let reads = 1; environ === "" && reads < ENVIRON_READS && isSameProcess(); reads += 1) environ = readAfterPause(file, proc.pause, isSameProcess);
  return environ ?? "";
}

/** The text of `file` after a `pause`, or null when it cannot be read or `isSameProcess` says the process is no longer the one first looked at. */
function readAfterPause(file: string, pause: HolderProc["pause"], isSameProcess: ProcessCheck): string | null {
  pause(ENVIRON_PAUSE_MS);
  const text = readOrNull(file);
  return isSameProcess() ? text : null;
}

/** The text of `file`, or null for a read that is refused or fails: unlike `textOf`, which a file that reads empty looks the same to. */
function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** Whether `environ`, the text of a `/proc/<pid>/environ`, names a `budget run` whose process is alive under `procDirectory`. */
function isInLiveBudgetRun(environ: string, procDirectory: string): boolean {
  const marker = environ.split("\0").find((entry) => entry.startsWith(`${RUN_ENV}=`));
  if (marker === undefined) return false;
  const pid = Number(marker.slice(RUN_ENV.length + 1).split(":", 1)[0]);
  return startTimeOf(pid, procDirectory) !== null;
}

/** The line `atomaut budget` prints for the holder of `slot` with no lease: its `label`, the `heldMs` it has held it, or that `isUnread` leaves the lease unknown. PURE. */
export function unleasedHolderWords({ slot, label, heldMs, isUnread }: UnleasedHolder): string {
  const holder = `suite slot ${slot}: ${label || "no record of by whom"}`;
  if (isUnread === true) return `${holder}: whether it has a lease cannot be read from here`;
  const held = heldMs === null ? "holds it" : `has held it for ${span(heldMs)}`;
  return `${holder} ${held} with no lease, so it gets no more cores`;
}
