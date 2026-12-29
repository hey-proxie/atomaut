/**
 * library: what is read and written about the runs that hold a suite slot (`src/suite-slots/suite-slots.ts` takes one for a command, `src/suite-slots/suite-slot-hold.ts` for the calling process).
 * It imports neither, so both can import it.
 *
 * A PROCESS'S `/proc/<pid>/environ` IS WHAT IT WAS STARTED WITH. A process that took a slot for itself sets `SLOT_ENV` afterwards, which that file never shows, so it is known
 * by the holder it started (`HOLDER_NAME`). Its workers and children do show the variable.
 */
import { appendFileSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { runUnitIn, ticketOfUnit } from "./run-of-process.ts";
import type { AcquiredRun, Holder, LiveProcess, Overrun, SlotFile, UnslottedRun, Waiting, WaitRecord } from "./suite-slot-record.types.ts";

/**
 * The one place every caller on the host can write, which is why the slots live there: a reviewer's `codex sandbox` with `writable_roots = ["/tmp"]` has a read-only home, so slots under
 * `~/.cache` refused it (`Read-only file system`, a11ign/a11ign#3935, found on #3932). A LITERAL `/tmp`, never `os.tmpdir()`: that honours `TMPDIR`, and a caller that points `TMPDIR` at a private
 * directory (a sandbox must) would get a private slot directory and so a limit of its own, which is the one thing the slots exist to prevent.
 */
const SHARED_TMP = "/tmp";

/**
 * What {@link SLOT_ENV} holds, and the logs say in the column of a slot, for a run of a few named test files, which takes no slot (HEY-552).
 */
export const NAMED_RUN = "named";

/** A slot's lock file, its number captured. */
const LOCK_FILE = /^slot-(\d+)\.lock$/;

/** Set in the environment of a command that is running in a slot, to the slot's number: how a script that re-runs itself under a slot knows it already is. */
export const SLOT_ENV = "ATOMAUT_SUITE_SLOT";
/** Names the directory holding the slots, for a test or an operator; by default a directory under `/tmp` (`slotDirectory`). */
export const SLOT_DIR_ENV = "ATOMAUT_SUITE_SLOT_DIR";

/**
 * The directory holding the slots: the SAME path for every caller on the host, whatever its `HOME`, `XDG_CACHE_HOME` or `TMPDIR`, because a path that varies with them is a limit per caller and
 * not per host (#3536). Per user (the uid in the name) so one user's directory, made 0700, cannot refuse another's; the agent host runs everything as one.
 * @param environment @returns {string}
 */
export function slotDirectory(environment: Record<string, string | undefined> = process.env): string {
  const override = environment[SLOT_DIR_ENV];
  if (override) return override;
  return join(SHARED_TMP, `agent-org-suite-slots-${process.getuid?.() ?? "shared"}`);
}
/** The record of runs that had to wait, inside the slot directory: one tab-separated line per wait, appended when the waiter gets its slot. */
export const WAITS_LOG = "waits.log";
/** The record of every run that took a slot: ISO time, slot, pid, slots held then, suites running outside a slot then, label. */
export const RUNS_LOG = "runs.log";
/** The record of runs ended for holding a slot too long (HEY-147): ISO time, pid, milliseconds held, slot, label. The holder of `suite-slot-hold.ts` writes the same line from `sh`. */
export const OVERRUNS_LOG = "overruns.log";
/** The record of runs ended for doing nothing (HEY-506), with the columns of {@link OVERRUNS_LOG}; written by the watch from `sh`. */
export const IDLE_ENDS_LOG = "idle-ends.log";
/** The record a process keeps in the slot directory while it waits for a lease of the board, `on-lease-<pid>` (HEY-506): its start time, so a later process with its pid is not taken for it. */
export const ON_LEASE_PREFIX = "on-lease-";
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
const FLOCK_LINE = /\bFLOCK\b.*\s([0-9a-f]+):([0-9a-f]+):(\d+)\s/;
/** The script a `node` process runs when it is a test run or a typecheck. */
const RSTEST_SCRIPT = /\/rstest(\.js)?$/;
const TSC_SCRIPT = /\/tsc$/;

/** The lock file of slot `index` in `directory`. */
export const lockFileOf = (directory: string, index: number): string => join(directory, `slot-${index}.lock`);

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
  return stat === "" ? 0 : Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ", STAT_PPID + 1)[STAT_PPID]);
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

/** The waiter that the record `name`, holding `text`, says: none for a record that does not read. */
export function waitingOf(name: string, text: string): Waiting[] {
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
  return startTimeIn(stat);
}

/** The start time in `stat`, the text of a `/proc/<pid>/stat`; null for no text. PURE. */
export function startTimeIn(stat: string): string | null {
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return stat === "" ? null : (fields[STAT_START] ?? null);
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


/** The holder of `slot` that its lock file, holding `record`, says. PURE. */
export function holderOf(slot: number, record: string): Holder {
  const [pid, since, ...label] = record.trim().split("\t");
  return { slot, pid: pid ? Number(pid) : null, since: since ? Number(since) : null, label: label.join("\t") };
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

/**
 * Whether `line` of `/proc/locks` is a `flock` on the file `stat` gives as `ino` on `device`. PURE.
 */
export function isLockOn(line: string, { dev: device, ino }: SlotFile): boolean {
  const [, major, minor, inode] = FLOCK_LINE.exec(line) ?? [];
  if (inode !== ino.toString()) return false;
  return Number.parseInt(major, 16) === majorOf(device) && Number.parseInt(minor, 16) === minorOf(device);
}

/** The major half of `device`, a Linux device number as `stat` gives it. */
const majorOf = (device: number): number => Math.floor(device / 0x1_00) % 0x10_00;

/** The minor half of `device`. */
const minorOf = (device: number): number => (device % 0x1_00) + (Math.floor(device / 0x10_00_00) * 0x1_00);

/** The inodes that `locks`, the text of `/proc/locks`, shows a `flock` on. PURE. */
export function lockedInodes(locks: string): Set<string | undefined> {
  const lines = locks.split("\n");
  return new Set(lines.map((line) => FLOCK_LINE.exec(line)?.[3]));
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
