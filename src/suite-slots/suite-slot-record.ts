/**
 * library: what is read and written about the runs that hold a suite slot (`src/suite-slots/suite-slots.ts` takes one for a command, `src/suite-slots/suite-slot-hold.ts` for the calling process).
 * It imports neither, so both can import it.
 *
 * A PROCESS'S `/proc/<pid>/environ` IS WHAT IT WAS STARTED WITH. A process that took a slot for itself sets `SLOT_ENV` afterwards, which that file never shows, so it is known
 * by the holder it started (`HOLDER_NAME`). Its workers and children do show the variable.
 */
import { appendFileSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { AcquiredRun, Holder, LiveProcess, Overrun, UnslottedRun, WaitRecord, Waiting } from "./suite-slot-record.types.ts";

/** Set in the environment of a command that is running in a slot, to the slot's number: how a script that re-runs itself under a slot knows it already is. */
export const SLOT_ENV = "ATOMAUT_SUITE_SLOT";
/** Names the directory holding the slots, for a test or an operator; by default a directory under `/tmp` (`slotDirectory`). */
export const SLOT_DIR_ENV = "ATOMAUT_SUITE_SLOT_DIR";
/** The record of runs that had to wait, inside the slot directory: one tab-separated line per wait, appended when the waiter gets its slot. */
export const WAITS_LOG = "waits.log";
/** The record of every run that took a slot: ISO time, slot, pid, slots held then, suites running outside a slot then, label. */
export const RUNS_LOG = "runs.log";
/** The record of runs ended for holding a slot too long (HEY-147): ISO time, pid, milliseconds held, slot, label. The holder of `suite-slot-hold.ts` writes the same line from `sh`. */
export const OVERRUNS_LOG = "overruns.log";
/** The record a waiting run keeps in the slot directory while it waits, `waiting-<pid>` (HEY-244): when it began, the process's start time and its label. */
export const WAITING_PREFIX = "waiting-";
/** The `$0` of the shell that holds a slot for the process that started it: how that process is told apart from one that holds none. */
export const HOLDER_NAME = "suite-slot-hold";

/** Where `HOLDER_NAME` sits in the holder's argv: `/bin/sh -c <script> <$0>`. */
const HOLDER_ARGV_INDEX = 3;
/** `/proc/<pid>/stat` after the `(comm)` field: state, ppid, and nice as the 17th. */
const STAT_PPID = 1;
const STAT_NICE = 16;
const STAT_START = 19;
/** A `flock` line of `/proc/locks`, with the inode of the locked file captured. */
const FLOCK_LINE = /\bFLOCK\b.*\s[0-9a-f]+:[0-9a-f]+:(\d+)\s/;
/** The script a `node` process runs when it is a test run or a typecheck. */
const RSTEST_SCRIPT = /\/rstest(\.js)?$/;
const TSC_SCRIPT = /\/tsc$/;

/** The lock file of slot `index` in `directory`. */
export const lockFileOf = (directory: string, index: number): string => join(directory, `slot-${index}.lock`);

/** `label` with the ticket of the run in front of it (`ATOMAUT_TICKET` of `environment`), so that a waiter reads who holds the slot. */
export function labelWithTicket(label: string, environment: Record<string, string | undefined>): string {
  const ticket = environment.ATOMAUT_TICKET;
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
  writeWaiting(wait);
}

/** Delete each record in `directory` of a waiter whose process is gone. */
function deleteGoneWaiting(directory: string): void {
  const goneWaiters = recordsIn(directory).filter((waiting) => !isLive(waiting));
  for (const gone of goneWaiters) clearWaiting(directory, gone.pid);
}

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
  rmSync(waitingFileOf(directory, pid), { force: true });
}

/** The runs that wait for a slot in `directory`, read from their records under `procDirectory`; a record whose process is gone is skipped, and the next waiter deletes it. */
export function waitersIn(directory: string, procDirectory = "/proc"): Waiting[] {
  return recordsIn(directory).filter((waiting) => isLive(waiting, procDirectory));
}

/** Every record of a waiter in `directory`, whether its process is there or not. */
function recordsIn(directory: string): Waiting[] {
  return entriesOf(directory).filter((name) => name.startsWith(WAITING_PREFIX)).flatMap((name) => waitingOf(name, textOf(join(directory, name))));
}

/** The waiter that the record `name`, holding `text`, says: none for a record that does not read. */
function waitingOf(name: string, text: string): Waiting[] {
  const pid = Number(name.slice(WAITING_PREFIX.length));
  const [began, startTime, ...label] = text.replace(/\n$/, "").split("\t");
  return startTime !== undefined && Number.isSafeInteger(pid) && Number.isFinite(Number(began)) ? [{ pid, began: Number(began), startTime, label: label.join("\t") }] : [];
}

/** Whether the process of `waiting` is still the one that wrote it: its pid is there under `procDirectory` with the start time it recorded. */
function isLive(waiting: Waiting, procDirectory = "/proc"): boolean {
  return startTimeOf(waiting.pid, procDirectory) === waiting.startTime;
}

/** The start time of process `pid` under `procDirectory` in clock ticks since boot, `stat`'s 22nd field; null for a process that is gone. */
export function startTimeOf(pid: number, procDirectory = "/proc"): string | null {
  const stat = textOf(join(procDirectory, String(pid), "stat"));
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return stat === "" ? null : (fields[STAT_START] ?? null);
}

/** The record of the waiter `pid` in `directory`. */
function waitingFileOf(directory: string, pid: number): string {
  return join(directory, `${WAITING_PREFIX}${pid}`);
}

/** Each of the first `slots` slots of `directory` that is locked now (`/proc/locks`), with what its holder recorded; a record of a holder that has gone, with the lock free, is no holder. */
export function holdersIn(directory: string, slots: number): Holder[] {
  return Array.from({ length: slots }, (_, slot) => slot).filter((slot) => lockedSlots(directory, [slot]) === 1).map((slot) => {
    const [pid, since, ...label] = textOf(lockFileOf(directory, slot)).trim().split("\t");
    return { slot, pid: pid ? Number(pid) : null, since: since ? Number(since) : null, label: label.join("\t") };
  });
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
  const others = Array.from({ length: run.slots }, (_, index) => index).filter((index) => index !== run.slot);
  return 1 + lockedSlots(run.slotDir, others);
}

/** How many of the slots numbered `indexes` in `directory` are locked now, as `/proc/locks` shows them. */
export function lockedSlots(directory: string, indexes: number[]): number {
  const locked = new Set(textOf("/proc/locks").split("\n").map((line) => FLOCK_LINE.exec(line)?.[1]));
  const inodes = indexes.map((index) => inodeOf(lockFileOf(directory, index)));
  return inodes.filter((inode) => inode !== undefined && locked.has(inode)).length;
}

function inodeOf(path: string): string | undefined {
  return statSync(path, { throwIfNoEntry: false })?.ino.toString();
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

/** The processes of `table` by their parent's pid. */
function byParent(table: Map<number, LiveProcess>): Map<number, LiveProcess[]> {
  const children = new Map<number, LiveProcess[]>();
  for (const live of table.values()) children.set(live.ppid, [...(children.get(live.ppid) ?? []), live]);
  return children;
}

/** `live` of `procDirectory`, with its `children`, as a run that holds no slot; null when it is none. */
function unslottedRun(live: LiveProcess, children: LiveProcess[], procDirectory: string): UnslottedRun | null {
  const kind = kindOf(live);
  if (kind === null || isInSlot(live, children, procDirectory)) return null;
  if (kind === "rstest" && !children.some(isNode)) return null;
  return { pid: live.pid, nice: live.nice, kind, command: live.argv.join(" ") };
}

/** Whether a process above `live` in `table` is itself a test run, whose count this one is part of. */
function isInsideAnotherSuite(live: LiveProcess, table: Map<number, LiveProcess>): boolean {
  for (let above = table.get(live.ppid); above !== undefined; above = table.get(above.ppid)) {
    if (kindOf(above) === "rstest") return true;
  }
  return false;
}

/** What `live` runs, when it is a test run or a typecheck. `rstest list` runs no test. */
function kindOf(live: LiveProcess): UnslottedRun["kind"] | null {
  if (!isNode(live)) return null;
  const at = live.argv.findIndex((argument) => RSTEST_SCRIPT.test(argument) || TSC_SCRIPT.test(argument));
  if (at < 1) return null;
  if (TSC_SCRIPT.test(live.argv[at])) return "tsc";
  return live.argv[at + 1] === "list" ? null : "rstest";
}

/**
 * Whether `live` was started inside a slot, or has a holder among its `children` that took one for it. An environment in `procDirectory` that cannot be read (another user's) is not
 * evidence that it has none.
 */
function isInSlot(live: LiveProcess, children: LiveProcess[], procDirectory: string): boolean {
  if (children.some((child) => child.argv[HOLDER_ARGV_INDEX] === HOLDER_NAME)) return true;
  const environ = textOf(join(procDirectory, String(live.pid), "environ"));
  return environ === "" || environ.split("\0").some((entry) => entry.startsWith(`${SLOT_ENV}=`));
}

function isNode(live: LiveProcess): boolean {
  return basename(live.argv[0] ?? "") === "node";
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
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return { pid, ppid: Number(fields[STAT_PPID]), nice: Number(fields[STAT_NICE]), argv: textOf(join(directory, "cmdline")).split("\0").filter(Boolean) };
}

/** The text of the file at `path` under `/proc`, or nothing: the process has ended, is another user's, or this is not Linux. */
function textOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
