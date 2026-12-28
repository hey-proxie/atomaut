// @ts-check
/**
 * The processes of each run (HEY-159): every process in a run's scopes and the cgroups below them, with what it has read from and written to the disk and the CPU time it has used. A leaf: the pressure watch reads a hold's cause
 * through it.
 *
 * THE DISK IS MEASURED PER PROCESS BECAUSE THE IO CONTROLLER IS NOT THERE: on a host whose user manager is not delegated `io` a scope has no `io.stat`, but `/proc/<pid>/io` is readable for the board user's own processes.
 * A PROCESS THAT ENDS WHILE IT IS READ IS LEFT OUT, never read as zero: a pid the kernel gave to another process after it ended is told apart by its start time.
 * A PROCESS THE BOARD IS REFUSED is kept and marked unread (HEY-367, HEY-460): it is unknown, not absent. Its disk figures are placeholders that no reader may add up or compare.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { RUN_SCOPE } from "../host-memory/reading.ts";
import type { ProcessIdentity } from "./hold.types.ts";
import { hostDiskBytes, liveDiskSeams } from "./host-disk.ts";
import type { DiskBytes } from "./host-disk.types.ts";
import type { ProcFile, ProcSeams, RunProcess, Where } from "./run-processes.types.ts";
import type { PidRef, ProcessFiles, ProcessReads, SliceDirectory, StatAndCmdline, StatLine } from "./run-processes.types.ts";



/** The scope of a heavy command that `atomaut budget run` names (`<unit>-cmd-<id>.scope`), and not the run's own (`<unit>-<time>.scope`). */
const BUDGET_SCOPE = /^agent-org-run-[^-]+-cmd-/;

/**
 * The reads of the pressure watch on this machine: the processes of the scopes it names, in the slice `sliceDirectory` gives (none when the slice has no directory), a process's start time and ended children, and what the host's physical disks have moved.
 *
 * @param sliceDirectory where the runs' slice is, or null when it has no directory
 */
export function liveProcessReads(sliceDirectory: SliceDirectory): Readonly<ProcessReads> {
  const seams = liveProcSeams();
  return {
    processes: (scopes) => processesOfSlice(seams, sliceDirectory, scopes),
    startOf: (pid) => startTimeOf(seams, pid),
    endedChildren: (pid) => endedChildrenOf(seams, pid),
    hostDisk: () => hostDiskBytes(liveDiskSeams()),
  };
}

/** The processes of the `scopes` of the slice `sliceDirectory` gives, or none when it gives no directory, read through `seams`. */
async function processesOfSlice(seams: ProcSeams, sliceDirectory: SliceDirectory, scopes: readonly string[]): Promise<RunProcess[]> {
  const attempted = await attemptAsync(sliceDirectory);
  const directory = attempted.ok ? attempted.value : null;
  return directory === null ? [] : readRunProcesses(seams, directory, scopes);
}

/**
 * Send `signal` to the process `pid`. A process that ended since it was checked refuses it, and that is nothing to say.
 *
 * @param pid the process to signal
 * @param signal what to send it
 */
export function signalProcess(pid: number, signal: "SIGTERM" | "SIGKILL"): void {
  attempt(() => process.kill(pid, signal));
}

/** This machine's reads. */
export const liveProcSeams = (): ProcSeams => ({
  children: async (directory) => {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  },
  read: (path) => readFile(path, "utf8"),
  procRoot: "/proc",
});

/**
 * The processes in the `scopes` (names) of the slice at `sliceDirectory`, each with what it has done. A scope or process that ends while it is read is left out. Never rejects.
 *
 * @param seams what is read through: the cgroup directories and the `/proc` files
 * @param sliceDirectory the runs' slice's cgroup directory
 * @param scopes the names of the scopes to read
 */
export async function readRunProcesses(seams: ProcSeams, sliceDirectory: string, scopes: readonly string[]): Promise<RunProcess[]> {
  const found = await Promise.all(scopes.map(async (scope) => {
    const unit = RUN_SCOPE.exec(scope)?.[1];
    if (unit === undefined) return [];
    const attemptedPids = await attemptAsync(() => pidsUnder(seams, join(sliceDirectory, scope)));
    const pids = attemptedPids.ok ? attemptedPids.value : [];
    const processes = await Promise.all(pids.map((pid) => processOf(seams, pid, { scope, unit, budget: BUDGET_SCOPE.test(scope) })));
    return processes.filter((process) => process !== null);
  }));
  return found.flat();
}

/**
 * The pids listed in the `cgroup.procs` of the cgroup at `directory` and of every cgroup below it. THROWS when `directory` cannot be listed.
 *
 * @param seams what is read through
 * @param directory the cgroup directory
 */
export async function pidsUnder(seams: Pick<ProcSeams, "read" | "children">, directory: string): Promise<number[]> {
  const attemptedOwn = await attemptAsync(() => seams.read(join(directory, "cgroup.procs")));
  const own = attemptedOwn.ok ? attemptedOwn.value : "";
  const below = await seams.children(directory);
  const nested = await Promise.all(below.map(async (name) => {
    const attempted = await attemptAsync(() => pidsUnder(seams, join(directory, name)));
    return attempted.ok ? attempted.value : [];
  }));
  return [...own.split("\n").filter((line) => /^\d+$/.test(line)).map(Number), ...nested.flat()];
}



const REFUSALS = new Set(["EACCES", "EPERM"]);

/** The states of a `/proc/<pid>/stat` of a process that has ended and is not yet reaped. Its `io` is refused like another user's. */
const ENDED_STATES = /\) [ZX] [^)]*$/;

/**
 * The process `pid`, as `where` places it, or null when it ended or cannot be read. `stat` is read after `io`, so that a process that ended meanwhile shows its end there.
 *
 * @param seams what is read through
 * @param pid the process
 * @param where the scope it was listed in, and the run's unit
 */
async function processOf(seams: ProcSeams, pid: number, where: Where): Promise<RunProcess | null> {
  const directory = join(seams.procRoot, String(pid));
  const [io, cmdlineRead] = await Promise.all([procFile(seams, join(directory, "io")), attemptAsync(() => seams.read(join(directory, "cmdline")))]);
  const cmdline = cmdlineRead.ok ? cmdlineRead.value : "";
  const stat = await procFile(seams, join(directory, "stat"));
  if (stat.text !== undefined && ENDED_STATES.test(stat.text)) return null;
  const known = knownProcess({ pid, ...where }, { stat: stat.text, io: io.text, cmdline });
  const hasEnded = stat.text === undefined && stat.refused !== true;
  if (known !== null || hasEnded || (io.refused ?? stat.refused) !== true) return known;
  return unreadProcess({ pid, ...where }, { stat: stat.text, cmdline });
}

async function procFile(seams: ProcSeams, path: string): Promise<ProcFile> {
  try {
    return { text: await seams.read(path) };
  } catch (error) {
    return REFUSALS.has((error as NodeJS.ErrnoException).code ?? "") ? { refused: true } : {};
  }
}

/** The process `who` whose `files` were all read, or null. PURE. */
function knownProcess(who: Where & Readonly<PidRef>, files: Readonly<ProcessFiles>): RunProcess | null {
  const parsed = files.stat === undefined ? null : parseStat(files.stat);
  const disk = files.io === undefined ? null : ioBytesOf(files.io);
  if (parsed === null || disk === null) return null;
  const { comm, ...counted } = parsed;
  return { ...who, ...counted, ...commandLineOf(files.cmdline, comm), diskBytes: disk.read + disk.written, readBytes: disk.read };
}

/** The refused process `who`, with what the `stat` of its `files` still says when that was read, and its command line. PURE. */
function unreadProcess(who: Where & PidRef, files: Readonly<StatAndCmdline>): RunProcess {
  const parsed = files.stat === undefined ? null : parseStat(files.stat);
  const { comm, ...counted } = parsed ?? { comm: "", ppid: 0, cpuTicks: 0, reapedTicks: 0, started: 0 };
  return { ...who, ...counted, ...commandLineOf(files.cmdline, comm), diskBytes: 0, readBytes: 0, unread: true };
}

/** The command line of the `/proc/<pid>/cmdline` text `cmdline`, or `comm` for a process that has none, and its arguments. PURE. */
function commandLineOf(cmdline: string, comm: string): Pick<RunProcess, "command" | "argv"> {
  const line = cmdline.replace(/\0+$/, "").replaceAll("\0", " ").trim();
  return { command: line === "" ? comm : line, argv: argvOf(cmdline) };
}

/**
 * The arguments of a `/proc/<pid>/cmdline`, which ends each one with a NUL byte, each whole: an argument that holds a space stays one. PURE.
 *
 * @param cmdline the file's text
 */
export const argvOf = (cmdline: string): string[] => (cmdline === "" ? [] : cmdline.replace(/\0$/, "").split("\0"));

/**
 * The start time of process `pid` now, or null when it is gone or cannot be read: a pid read again with another start time is another process. Never rejects.
 *
 * @param seams what is read through
 * @param pid the process
 */
export async function startTimeOf(seams: ProcSeams, pid: number): Promise<number | null> {
  const attempted = await attemptAsync(() => seams.read(join(seams.procRoot, String(pid), "stat")));
  return attempted.ok ? (parseStat(attempted.value)?.started ?? null) : null;
}

/**
 * The children of process `pid`, of any of its threads, that have ended and are not reaped, or none when they cannot be read. Never rejects.
 *
 * @param seams what is read through
 * @param pid the parent
 */
export async function endedChildrenOf(seams: ProcSeams, pid: number): Promise<ProcessIdentity[]> {
  const tasks = join(seams.procRoot, String(pid), "task");
  const threads = await attemptAsync(() => seams.children(tasks));
  const lists = await Promise.all((threads.ok ? threads.value : []).map((thread) => procFile(seams, join(tasks, thread, "children"))));
  const children = lists.flatMap(({ text }) => text?.split(" ").filter((each) => each.trim() !== "").map(Number) ?? []);
  const found = await Promise.all(children.map((child) => endedProcessOf(seams, child)));
  return found.filter((child) => child !== null);
}

/** The process `pid` when its `stat`, read through `seams`, says it has ended, else null. */
async function endedProcessOf(seams: ProcSeams, pid: number): Promise<ProcessIdentity | null> {
  const { text } = await procFile(seams, join(seams.procRoot, String(pid), "stat"));
  if (text === undefined || !ENDED_STATES.test(text)) return null;
  const stat = parseStat(text);
  return stat === null ? null : { pid, started: stat.started };
}

/**
 * What a `/proc/<pid>/stat` line says: the command's name, the parent, the CPU ticks (user and system), those of the reaped children and the start time. The name is in parentheses and may hold spaces and parentheses, so the fields are counted from the LAST
 * closing parenthesis. PURE.
 *
 * @param text the line
 */
export function parseStat(text: string): Readonly<StatLine> | null {
  const open = text.indexOf("(");
  const close = text.lastIndexOf(")");
  if (open === -1 || close < open) return null;
  const fields = text.slice(close + 1).trim().split(/\s+/);
  const [ppid, utime, stime, cutime, cstime, started] = [fields[1], fields[11], fields[12], fields[13], fields[14], fields[19]].map(Number);
  if ([ppid, utime, stime, cutime, cstime, started].some((value) => value === undefined || !Number.isSafeInteger(value))) return null;
  return { comm: text.slice(open + 1, close), ppid: ppid!, cpuTicks: utime! + stime!, reapedTicks: cutime! + cstime!, started: started! };
}

/**
 * What a `/proc/<pid>/io` says the process has moved on the disk: `read_bytes` and `write_bytes`, which count what reached the storage and not what the page cache served. PURE.
 *
 * @param text the file's text
 */
export function parseIo(text: string): number | null {
  const bytes = ioBytesOf(text);
  return bytes === null ? null : bytes.read + bytes.written;
}

/**
 * The bytes a `/proc/<pid>/io`, or a thread's, says were read from the disk and written to it, or null when it does not say. PURE.
 *
 * @param text the file's text
 */
export function ioBytesOf(text: string): DiskBytes | null {
  const read = /^read_bytes: (\d+)$/m.exec(text)?.[1];
  const written = /^write_bytes: (\d+)$/m.exec(text)?.[1];
  return read === undefined || written === undefined ? null : { read: Number(read), written: Number(written) };
}
