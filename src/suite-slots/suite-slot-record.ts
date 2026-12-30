/**
 * library: what is read and written about the runs that hold a suite slot (`src/suite-slots/suite-slots.ts` takes one for a command, `src/suite-slots/suite-slot-hold.ts` for the calling process).
 * It imports neither, so both can import it.
 */
import { appendFileSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { runUnitIn, ticketOfUnit } from "./run-of-process.ts";
import type { AcquiredRun, Holder, LiveProcess, Overrun, SlotFile, UnslottedRun, Waiting, WaitRecord } from "./suite-slot-record.types.ts";
import { isLockOn } from "./suite-slot-record/lock-table.ts";
import { parentAndNiceIn, parentIn, startTimeIn } from "./suite-slot-record/proc-stat.ts";
import { LOCK_FILE, lockFileOf, ON_LEASE_PREFIX, OVERRUNS_LOG, RUNS_LOG, WAITING_PREFIX } from "./suite-slot-record/slot-folder.ts";
import { holderOf, waitingOf } from "./suite-slot-record/slot-records.ts";
import { byParent, hasHolderChild, isInsideAnotherSuite, isNode, kindOf, saysInSlot } from "./suite-slot-record/unslotted-runs.ts";

/** `label` with the ticket of the run in front of it (`ATOMAUT_TICKET` of `environment`, else the run of this process's cgroup under `procDirectory`), so that a waiter reads who holds the slot. */
export function labelWithTicket(label: string, environment: Record<string, string | undefined>, procDirectory = "/proc"): string {
  const ticket = environment.ATOMAUT_TICKET || ticketOfUnit(runUnitOfProcess(process.pid, procDirectory));
  return `${ticket ? `ticket ${ticket}` : "no ticket"} · ${label}`;
}

/**
 * Append the line that says `run` took a slot, with how many slots were held and how many suites ran outside one at that moment. A record that cannot be written is said on the
 * run's `write`, and the run still runs.
 */
export function recordRun(run: AcquiredRun): void {
  const outside = runsOutsideSlot().filter(({ kind }) => kind === "rstest").length;
  const fields = [new Date(run.at).toISOString(), run.slot, run.pid, slotsHeldWith(run), outside, run.label];
  try {
    appendFileSync(join(run.slotDir, RUNS_LOG), `${fields.join("\t")}\n`);
  } catch (error) {
    run.write(`suite-slots: could not record this run in ${join(run.slotDir, RUNS_LOG)}: ${(error as Error).message}\n`);
  }
}

/** Append the line that says `run` is being ended. A record that cannot be written is said on the run's `write`, and the run is still ended. */
export function recordOverrun(run: Overrun): void {
  const fields = [new Date(run.at).toISOString(), run.pid, run.heldMs, run.slot, run.label];
  try {
    appendFileSync(join(run.slotDir, OVERRUNS_LOG), `${fields.join("\t")}\n`);
  } catch (error) {
    run.write(`suite-slots: could not record this run in ${join(run.slotDir, OVERRUNS_LOG)}: ${(error as Error).message}\n`);
  }
}

/**
 * Record that the process of `wait` waits for a slot, and delete the records of waiters that are gone. A record that cannot be written is said once on its `write`, and the run goes on: the record is how
 * `suite-slot-waits` reads who waits, and the limit is the point.
 */
export function recordWaiting(wait: WaitRecord): void {
  deleteGoneWaiting(wait.dir);
  deleteGoneLeaseWaits(wait.dir);
  writeWaiting(wait);
}

/** Delete each record in `directory` of a waiter whose process is gone. */
function deleteGoneWaiting(directory: string): void {
  const goneWaiters = recordsIn(directory).filter((waiting) => !isLive(waiting));
  for (const gone of goneWaiters) clearWaiting(directory, gone.pid);
}

/** Delete each record in `directory` of a wait for a lease whose process is gone: a `budget run` that was signalled while it waited left it. */
function deleteGoneLeaseWaits(directory: string): void {
  const names = entriesOf(directory).filter((name) => name.startsWith(ON_LEASE_PREFIX));
  const gone = names.filter((name) => !isLiveLeaseWait(directory, name));
  for (const name of gone) removeRecord(join(directory, name));
}

/** Whether the process that the record `name` in `directory` is of is still the one that wrote it. */
function isLiveLeaseWait(directory: string, name: string): boolean {
  const written = textOf(join(directory, name)).trim();
  return startTimeOf(Number(name.slice(ON_LEASE_PREFIX.length))) === written;
}

/** Delete the record at `file`, if it is there. */
const removeRecord = (file: string): void => rmSync(file, { force: true });

/** Write the record of `wait`. */
function writeWaiting(wait: WaitRecord): void {
  const file = waitingFileOf(wait.dir, wait.pid);
  try {
    writeFileSync(file, `${[wait.began, startTimeOf(wait.pid) ?? "", wait.label].join("\t")}\n`);
  } catch (error) {
    wait.write(`suite-slots: could not record this wait in ${file}: ${(error as Error).message}\n`);
  }
}

/** The wait of `pid` in `directory` is over: its record is deleted. */
export function clearWaiting(directory: string, pid: number): void {
  removeRecord(waitingFileOf(directory, pid));
}

/** Record in `directory` that process `pid` waits for a lease. A folder that is not there has no holder to read it, so nothing is written; no failure stops the wait. */
export async function recordLeaseWait(directory: string, pid: number): Promise<void> {
  try {
    await writeFile(leaseWaitFileOf(directory, pid), `${startTimeOf(pid) ?? ""}\n`);
  } catch {
    return;
  }
}

/** The wait of `pid` for a lease is over: its record in `directory` is deleted. */
export async function clearLeaseWait(directory: string, pid: number): Promise<void> {
  await rm(leaseWaitFileOf(directory, pid), { force: true });
}

const leaseWaitFileOf = (directory: string, pid: number): string => join(directory, `${ON_LEASE_PREFIX}${pid}`);

/**
 * The first slot of `directory` that a process above this one under `procDirectory` holds, or null: a run below a holder is inside its slot (HEY-506). A slot this
 * process holds itself does not count: a caller that no longer says so in its environment asks for another (HEY-505), and one that still does is inside a slot by that.
 */
export function slotHeldByAncestor(directory: string, procDirectory = "/proc"): number | null {
  const holders = holdersIn(directory);
  if (holders.length === 0) return null;
  for (let pid = parentOf(process.pid, procDirectory); pid > 1; pid = parentOf(pid, procDirectory)) {
    const held = holders.find((holder) => holder.pid === pid);
    if (held !== undefined) return held.slot;
  }
  return null;
}

/** The parent of `pid` under `procDirectory`, or 0 for a process that is gone. */
function parentOf(pid: number, procDirectory: string): number {
  const stat = textOf(join(procDirectory, String(pid), "stat"));
  return parentIn(stat);
}

/** The run unit of process `pid` under `procDirectory`, or null when its cgroup cannot be read or is no run's. */
export function runUnitOfProcess(pid: number, procDirectory = "/proc"): string | null {
  const cgroup = textOf(join(procDirectory, String(pid), "cgroup"));
  return runUnitIn(cgroup);
}

/** Whether a suite that holds a slot of `directory` runs below the process `above`. */
export const hasHolderBelow = (directory: string, above: number): boolean => holdersIn(directory).some((holder) => holder.pid !== null && isBelow(holder.pid, above));

/** Whether a process below `above`, other than `self`, holds one of the host's slots in `directory` (HEY-575). */
export const hasSlotHolderBelow = (directory: string, above: number, self: number = process.pid): boolean =>
  holdersIn(directory).some((holder) => holder.pid !== null && holder.pid !== self && isBelow(holder.pid, above));

/** Whether `above` is among the parents of `pid`. */
function isBelow(pid: number, above: number): boolean {
  for (let parent = parentOf(pid, "/proc"); parent > 1; parent = parentOf(parent, "/proc")) {
    if (parent === above) return true;
  }
  return false;
}

/** The runs that wait for a slot in `directory`, read from their records under `procDirectory`; a record whose process is gone is skipped, and the next waiter deletes it. */
export function waitersIn(directory: string, procDirectory = "/proc"): Waiting[] {
  return recordsIn(directory).filter((waiting) => isLive(waiting, procDirectory));
}

/** Every record of a waiter in `directory`, whether its process is there or not. */
function recordsIn(directory: string): Waiting[] {
  return entriesOf(directory).filter((name) => name.startsWith(WAITING_PREFIX)).flatMap((name) => waitingOf(name, textOf(join(directory, name))));
}

/** Whether the process of `waiting` is still the one that wrote it: its pid is there under `procDirectory` with the start time it recorded. */
function isLive(waiting: Waiting, procDirectory = "/proc"): boolean {
  return startTimeOf(waiting.pid, procDirectory) === waiting.startTime;
}

/** The start time of process `pid` under `procDirectory` in clock ticks since boot, `stat`'s 22nd field; null for a process that is gone. */
export function startTimeOf(pid: number, procDirectory = "/proc"): string | null {
  const stat = textOf(join(procDirectory, String(pid), "stat"));
  return startTimeIn(stat);
}

/** The record of the waiter `pid` in `directory`. */
function waitingFileOf(directory: string, pid: number): string {
  return join(directory, `${WAITING_PREFIX}${pid}`);
}

/** Each slot of `directory` that is locked now (`/proc/locks`), with what its holder recorded; a record of a holder that has gone, with the lock free, is no holder. */
export function holdersIn(directory: string): Holder[] {
  return slotNumbersIn(directory).filter((slot) => lockedSlots(directory, [slot]) === 1).map((slot) => holderOf(slot, textOf(lockFileOf(directory, slot))));
}

/** The numbers of the slots that have a lock file in `directory`, from 0 up: a slot is the record of a suite that runs, and there is no highest number (HEY-552). */
export function slotNumbersIn(directory: string): number[] {
  return entriesOf(directory).flatMap((name) => LOCK_FILE.exec(name)?.slice(1) ?? []).map(Number).toSorted((a, b) => a - b);
}

/** The pid of every process `pid` has started, and theirs, as `procDirectory` shows them now. */
export function descendantsOf(pid: number, procDirectory = "/proc"): number[] {
  const tasks = join(procDirectory, String(pid), "task");
  const children = entriesOf(tasks).flatMap((task) => textOf(join(tasks, task, "children")).split(" ").filter(Boolean).map(Number));
  return children.flatMap((child) => [child, ...descendantsOf(child, procDirectory)]);
}

/**
 * How many slots were held when `run` took its own: its own, which a short command may have let go of by now, and every other one that is locked. Read from `/proc/locks`,
 * because trying a lock to find out would take it. A sandbox with a pid namespace of its own is shown none of these locks, so what it records is 1: never too many.
 */
function slotsHeldWith(run: AcquiredRun): number {
  const others = slotNumbersIn(run.slotDir).filter((index) => index !== run.slot);
  return 1 + lockedSlots(run.slotDir, others);
}

/** How many of the slots numbered `indexes` in `directory` are locked now, as `/proc/locks` shows them. */
export function lockedSlots(directory: string, indexes: number[]): number {
  return indexes.filter((index) => isSlotLocked(directory, index)).length;
}

/**
 * Whether `/proc/locks` shows the lock of slot `index` in `directory` as held. A run that takes a slot looks so first, and starts no program for one shown held. The device is matched with the inode, so that a lock on another filesystem is never read as this slot's, which would leave a free slot untried.
 */
export function isSlotLocked(directory: string, index: number): boolean {
  const file = statOf(lockFileOf(directory, index));
  if (file === undefined) return false;
  return textOf("/proc/locks").split("\n").some((line) => isLockOn(line, file));
}

function statOf(path: string): SlotFile | undefined {
  return statSync(path, { throwIfNoEntry: false });
}

/**
 * The test runs and typechecks that are running now and hold no slot, read from `procDirectory`. An rstest run counts once it has started a worker: before that it may be waiting for a
 * slot.
 */
export function runsOutsideSlot(procDirectory = "/proc"): UnslottedRun[] {
  const table = liveProcesses(procDirectory);
  const childrenOf = byParent(table);
  return table.values().flatMap((live) => {
    const run = unslottedRun(live, childrenOf.get(live.pid) ?? [], procDirectory);
    return run === null || isInsideAnotherSuite(live, table) ? [] : [run];
  }).toArray();
}

/** `live` of `procDirectory`, with its `children`, as a run that holds no slot; null when it is none. */
function unslottedRun(live: LiveProcess, children: LiveProcess[], procDirectory: string): UnslottedRun | null {
  const kind = kindOf(live);
  if (kind === null || isInSlot(live, children, procDirectory)) return null;
  if (kind === "rstest" && !children.some(isNode)) return null;
  return { pid: live.pid, nice: live.nice, kind, command: live.argv.join(" ") };
}

/**
 * Whether `live` was started inside a slot, or has a holder among its `children` that took one for it. Its environment is read from `procDirectory`.
 */
function isInSlot(live: LiveProcess, children: LiveProcess[], procDirectory: string): boolean {
  if (hasHolderChild(children)) return true;
  const environ = textOf(join(procDirectory, String(live.pid), "environ"));
  return saysInSlot(environ);
}

/** Every live process in `procDirectory`, by pid. */
function liveProcesses(procDirectory: string): Map<number, LiveProcess> {
  return new Map(processIds(procDirectory).map((pid) => [pid, readProcess(pid, join(procDirectory, String(pid)))]));
}

function processIds(procDirectory: string): number[] {
  return entriesOf(procDirectory).filter((name) => /^\d+$/.test(name)).map(Number);
}

/** The names in the directory at `path` under `/proc`: empty for a process that has ended, or where there is no `/proc`. */
function entriesOf(path: string): string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

function readProcess(pid: number, directory: string): LiveProcess {
  const stat = textOf(join(directory, "stat"));
  return { pid, ...parentAndNiceIn(stat), argv: textOf(join(directory, "cmdline")).split("\0").filter(Boolean) };
}

/** The text of the file at `path`, one under `/proc` or in a slot folder, or nothing: there is none, it is another user's, or this is not Linux. */
export function textOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** Whether slot `index` of `directory` has its lock file. */
export function hasLockFile(directory: string, index: number): boolean {
  return isThere(lockFileOf(directory, index));
}

/** Whether there is anything at `path`. */
export function isThere(path: string): boolean {
  return statOf(path) !== undefined;
}
