/**
 * library: what is read and written about the runs that hold a suite slot (`src/suite-slots.ts` takes one for a command, `src/suite-slot-hold.ts` for the calling process).
 * It imports neither, so both can import it.
 *
 * A PROCESS'S `/proc/<pid>/environ` IS WHAT IT WAS STARTED WITH. A process that took a slot for itself sets `SLOT_ENV` afterwards, which that file never shows, so it is known
 * by the holder it started (`HOLDER_NAME`). Its workers and children do show the variable.
 */
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

/** Set in the environment of a command that is running in a slot, to the slot's number: how a script that re-runs itself under a slot knows it already is. */
export const SLOT_ENV = "AGENT_ORG_SUITE_SLOT";
/** The record of runs that had to wait, inside the slot directory: one tab-separated line per wait, appended when the waiter gets its slot. */
export const WAITS_LOG = "waits.log";
/** The record of every run that took a slot: ISO time, slot, pid, slots held then, suites running outside a slot then, label. */
export const RUNS_LOG = "runs.log";
/** The record of runs ended for holding a slot too long (HEY-147): ISO time, pid, milliseconds held, slot, label. The holder of `suite-slot-hold.ts` writes the same line from `sh`. */
export const OVERRUNS_LOG = "overruns.log";
/** The `$0` of the shell that holds a slot for the process that started it: how that process is told apart from one that holds none. */
export const HOLDER_NAME = "suite-slot-hold";

/** Where `HOLDER_NAME` sits in the holder's argv: `/bin/sh -c <script> <$0>`. */
const HOLDER_ARGV_INDEX = 3;
/** `/proc/<pid>/stat` after the `(comm)` field: state, ppid, and nice as the 17th. */
const STAT_PPID = 1;
const STAT_NICE = 16;
/** A `flock` line of `/proc/locks`, with the inode of the locked file captured. */
const FLOCK_LINE = /\bFLOCK\b.*\s[0-9a-f]+:[0-9a-f]+:(\d+)\s/;
/** The script a `node` process runs when it is a test run or a typecheck. */
const RSTEST_SCRIPT = /\/rstest(\.js)?$/;
const TSC_SCRIPT = /\/tsc$/;

/** The lock file of slot `index` in `dir`. */
export const lockFileOf = (dir: string, index: number): string => join(dir, `slot-${index}.lock`);

/** `label` with the ticket of the run in front of it (`AGENT_ORG_TICKET` of `env`), so that a waiter reads who holds the slot. */
export function labelWithTicket(label: string, env: Record<string, string | undefined>): string {
  const ticket = env.AGENT_ORG_TICKET;
  return `${ticket ? `ticket ${ticket}` : "no ticket"} · ${label}`;
}

/** The run that has just taken slot `slot` of the `slots` in `slotDir`. */
export interface AcquiredRun { slotDir: string; slot: number; slots: number; pid: number; label: string; at: number; write: (text: string) => void }

/**
 * Append the line that says `run` took a slot, with how many slots were held and how many suites ran outside one at that moment. A record that cannot be written is said on the
 * run's `write`, and the run still runs.
 */
export function recordRun(run: AcquiredRun): void {
  const outside = runsOutsideSlot().filter(({ kind }) => kind === "rstest").length;
  const fields = [new Date(run.at).toISOString(), run.slot, run.pid, slotsHeldWith(run), outside, run.label];
  try {
    appendFileSync(join(run.slotDir, RUNS_LOG), `${fields.join("\t")}\n`);
  } catch (cause) {
    run.write(`suite-slots: could not record this run in ${join(run.slotDir, RUNS_LOG)}: ${(cause as Error).message}\n`);
  }
}

/** A run that has held slot `slot` in `slotDir` for `heldMs`, which is too long. */
export interface Overrun { slotDir: string; slot: number; pid: number; label: string; heldMs: number; at: number; write: (text: string) => void }

/** Append the line that says `run` is being ended. A record that cannot be written is said on the run's `write`, and the run is still ended. */
export function recordOverrun(run: Overrun): void {
  const fields = [new Date(run.at).toISOString(), run.pid, run.heldMs, run.slot, run.label];
  try {
    appendFileSync(join(run.slotDir, OVERRUNS_LOG), `${fields.join("\t")}\n`);
  } catch (cause) {
    run.write(`suite-slots: could not record this run in ${join(run.slotDir, OVERRUNS_LOG)}: ${(cause as Error).message}\n`);
  }
}

/** The pid of every process `pid` has started, and theirs, as `procDir` shows them now. */
export function descendantsOf(pid: number, procDir = "/proc"): number[] {
  const tasks = join(procDir, String(pid), "task");
  const children = entriesOf(tasks).flatMap((task) => textOf(join(tasks, task, "children")).split(" ").filter(Boolean).map(Number));
  return children.flatMap((child) => [child, ...descendantsOf(child, procDir)]);
}

/**
 * How many slots were held when `run` took its own: its own, which a short command may have let go of by now, and every other one that is locked. Read from `/proc/locks`,
 * because trying a lock to find out would take it. A sandbox with a pid namespace of its own is shown none of these locks, so what it records is 1: never too many.
 */
function slotsHeldWith(run: AcquiredRun): number {
  const others = Array.from({ length: run.slots }, (_, index) => index).filter((index) => index !== run.slot);
  return 1 + lockedSlots(run.slotDir, others);
}

/** How many of the slots numbered `indexes` in `dir` are locked now, as `/proc/locks` shows them. */
export function lockedSlots(dir: string, indexes: number[]): number {
  const locked = new Set(textOf("/proc/locks").split("\n").map((line) => FLOCK_LINE.exec(line)?.[1]));
  const inodes = indexes.map((index) => inodeOf(lockFileOf(dir, index)));
  return inodes.filter((inode) => inode !== undefined && locked.has(inode)).length;
}

function inodeOf(path: string): string | undefined {
  return statSync(path, { throwIfNoEntry: false })?.ino.toString();
}

/** A test run or a typecheck that is running and holds no slot. */
export interface UnslottedRun { pid: number; nice: number; kind: "rstest" | "tsc"; command: string }

/** One live process, as `/proc` shows it. */
interface LiveProcess { pid: number; ppid: number; nice: number; argv: string[] }

/**
 * The test runs and typechecks that are running now and hold no slot, read from `procDir`. An rstest run counts once it has started a worker: before that it may be waiting for a
 * slot.
 */
export function runsOutsideSlot(procDir = "/proc"): UnslottedRun[] {
  const table = liveProcesses(procDir);
  const childrenOf = byParent(table);
  return [...table.values()].flatMap((live) => {
    const run = unslottedRun(live, childrenOf.get(live.pid) ?? [], procDir);
    return run === null || insideAnotherSuite(live, table) ? [] : [run];
  });
}

/** The processes of `table` by their parent's pid. */
function byParent(table: Map<number, LiveProcess>): Map<number, LiveProcess[]> {
  const children = new Map<number, LiveProcess[]>();
  for (const live of table.values()) children.set(live.ppid, [...(children.get(live.ppid) ?? []), live]);
  return children;
}

/** `live` of `procDir`, with its `children`, as a run that holds no slot; null when it is none. */
function unslottedRun(live: LiveProcess, children: LiveProcess[], procDir: string): UnslottedRun | null {
  const kind = kindOf(live);
  if (kind === null || inSlot(live, children, procDir)) return null;
  if (kind === "rstest" && !children.some(isNode)) return null;
  return { pid: live.pid, nice: live.nice, kind, command: live.argv.join(" ") };
}

/** Whether a process above `live` in `table` is itself a test run, whose count this one is part of. */
function insideAnotherSuite(live: LiveProcess, table: Map<number, LiveProcess>): boolean {
  for (let above = table.get(live.ppid); above !== undefined; above = table.get(above.ppid)) {
    if (kindOf(above) === "rstest") return true;
  }
  return false;
}

/** What `live` runs, when it is a test run or a typecheck. `rstest list` runs no test. */
function kindOf(live: LiveProcess): UnslottedRun["kind"] | null {
  if (!isNode(live)) return null;
  const at = live.argv.findIndex((arg) => RSTEST_SCRIPT.test(arg) || TSC_SCRIPT.test(arg));
  if (at < 1) return null;
  if (TSC_SCRIPT.test(live.argv[at])) return "tsc";
  return live.argv[at + 1] === "list" ? null : "rstest";
}

/**
 * Whether `live` was started inside a slot, or has a holder among its `children` that took one for it. An environment in `procDir` that cannot be read (another user's) is not
 * evidence that it has none.
 */
function inSlot(live: LiveProcess, children: LiveProcess[], procDir: string): boolean {
  if (children.some((child) => child.argv[HOLDER_ARGV_INDEX] === HOLDER_NAME)) return true;
  const environ = textOf(join(procDir, String(live.pid), "environ"));
  return environ === "" || environ.split("\0").some((entry) => entry.startsWith(`${SLOT_ENV}=`));
}

function isNode(live: LiveProcess): boolean {
  return basename(live.argv[0] ?? "") === "node";
}

/** Every live process in `procDir`, by pid. */
function liveProcesses(procDir: string): Map<number, LiveProcess> {
  return new Map(processIds(procDir).map((pid) => [pid, readProcess(pid, join(procDir, String(pid)))]));
}

function processIds(procDir: string): number[] {
  return entriesOf(procDir).filter((name) => /^\d+$/.test(name)).map(Number);
}

/** The names in the directory at `path` under `/proc`: empty for a process that has ended, or where there is no `/proc`. */
function entriesOf(path: string): string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

function readProcess(pid: number, dir: string): LiveProcess {
  const stat = textOf(join(dir, "stat"));
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return { pid, ppid: Number(fields[STAT_PPID]), nice: Number(fields[STAT_NICE]), argv: textOf(join(dir, "cmdline")).split("\0").filter(Boolean) };
}

/** The text of the file at `path` under `/proc`, or nothing: the process has ended, is another user's, or this is not Linux. */
function textOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
