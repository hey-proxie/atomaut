// @ts-check
/**
 * The processes of each run (HEY-159): every process in a run's scopes and the cgroups below them, with what it has read from and written to the disk and the CPU time it has used. A leaf: the pressure watch reads a hold's cause
 * through it.
 *
 * THE DISK IS MEASURED PER PROCESS BECAUSE THE IO CONTROLLER IS NOT THERE: on a host whose user manager is not delegated `io` a scope has no `io.stat`, but `/proc/<pid>/io` is readable for the board user's own processes.
 * A PROCESS THAT ENDS WHILE IT IS READ IS LEFT OUT, never read as zero: a pid the kernel gave to another process after it ended is told apart by its start time.
 * A PROCESS THE BOARD IS REFUSED is left out too, except by a reading that asks to keep it (`keepRefused`, HEY-367): there it is marked unread, since it is unknown and not absent.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { RUN_SCOPE } from "../host-memory/reading.ts";
import { type DiskBytes, hostDiskBytes, liveDiskSeams } from "./host-disk.ts";

/** One process of a run: who it is (pid and start time, which tell it from a process that reused the pid), its parent, its command line, what it has moved on the disk and used of the CPU, and the scope it is in. */
export type RunProcess = Readonly<{
  pid: number;
  ppid: number;
  /** The process's start time in clock ticks since boot: with the pid, what names it. */
  started: number;
  command: string;
  /** The command line as the kernel keeps it, each argument whole (HEY-246). */
  argv: readonly string[];
  diskBytes: number;
  /** What of {@link RunProcess.diskBytes} was read (HEY-326). Both counts hold those of the children the process has reaped. */
  readBytes: number;
  cpuTicks: number;
  /** The CPU ticks of the children the process has reaped (HEY-367): a command that runs many short children does its work there. */
  reapedTicks: number;
  scope: string;
  /** The run the scope belongs to (its unit). */
  unit: string;
  /** Whether the scope is one of an `atomaut budget run` command's, which holds only a command. */
  budget: boolean;
  /** Set when the board was refused the process's `io` or `stat` (HEY-367). Its disk figures are then 0 and were not read; with `stat` refused, `ppid` is 0, which says its parent is not known. */
  unread?: true;
}>;

/** What the reading reads through: the directories below a cgroup directory, a file's text, and where `/proc` is. */
export type ProcSeams = Readonly<{
  children: (dir: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
  procRoot: string;
  /** Keep a process the board is refused, marked {@link RunProcess.unread}, in place of leaving it out. */
  keepRefused?: boolean;
}>;

/** The scope of a heavy command that `atomaut budget run` names (`<unit>-cmd-<id>.scope`), and not the run's own (`<unit>-<time>.scope`). */
const BUDGET_SCOPE = /^agent-org-run-[^-]+-cmd-/;

/**
 * The reads of the pressure watch on this machine: the processes of the scopes it names, in the slice `sliceDir` gives (none when the slice has no directory), a process's start time, and what the host's physical disks have moved.
 *
 * @param sliceDir where the runs' slice is, or null when it has no directory
 * @param reading how the processes are read
 */
export function liveProcessReads(sliceDir: () => Promise<string | null>, reading: Pick<ProcSeams, "keepRefused"> = {}): Readonly<{ processes: (scopes: readonly string[]) => Promise<RunProcess[]>; startOf: (pid: number) => Promise<number | null>; hostDisk: () => Promise<DiskBytes | null> }> {
  const seams = { ...liveProcSeams(), ...reading };
  return {
    processes: async (scopes) => {
      const dir = await sliceDir().catch(() => null);
      return dir === null ? [] : readRunProcesses(seams, dir, scopes);
    },
    startOf: (pid) => startTimeOf(seams, pid),
    hostDisk: () => hostDiskBytes(liveDiskSeams()),
  };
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
  children: async (dir) => (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name),
  read: (path) => readFile(path, "utf8"),
  procRoot: "/proc",
});

/**
 * The processes in the `scopes` (names) of the slice at `sliceDir`, each with what it has done. A scope or process that ends while it is read is left out. Never rejects.
 *
 * @param seams what is read through: the cgroup directories and the `/proc` files
 * @param sliceDir the runs' slice's cgroup directory
 * @param scopes the names of the scopes to read
 */
export async function readRunProcesses(seams: ProcSeams, sliceDir: string, scopes: readonly string[]): Promise<RunProcess[]> {
  const found = await Promise.all(scopes.map(async (scope) => {
    const unit = RUN_SCOPE.exec(scope)?.[1];
    if (unit === undefined) return [];
    const pids = await pidsUnder(seams, join(sliceDir, scope)).catch(() => []);
    const processes = await Promise.all(pids.map((pid) => processOf(seams, pid, { scope, unit, budget: BUDGET_SCOPE.test(scope) })));
    return processes.filter((process) => process !== null);
  }));
  return found.flat();
}

/**
 * The pids listed in the `cgroup.procs` of the cgroup at `dir` and of every cgroup below it. THROWS when `dir` cannot be listed.
 *
 * @param seams what is read through
 * @param dir the cgroup directory
 */
async function pidsUnder(seams: ProcSeams, dir: string): Promise<number[]> {
  const own = await seams.read(join(dir, "cgroup.procs")).catch(() => "");
  const below = await seams.children(dir);
  const nested = await Promise.all(below.map((name) => pidsUnder(seams, join(dir, name)).catch(() => [])));
  return [...own.split("\n").filter((line) => /^\d+$/.test(line)).map(Number), ...nested.flat()];
}

/** Where a process was listed: its scope, and the run's unit. */
type Where = Pick<RunProcess, "scope" | "unit" | "budget">;

/** One `/proc` file of a process: its text, or that the board was refused it. Both are unset for a process that ended. */
type ProcFile = Readonly<{ text?: string; refused?: true }>;

const REFUSALS = new Set(["EACCES", "EPERM"]);

/** The states of a `/proc/<pid>/stat` of a process that has ended and is not yet reaped. Its `io` is refused like another user's. */
const ENDED_STATES = /\) [ZX] [^)]*$/;

const procFile = (seams: ProcSeams, path: string): Promise<ProcFile> => seams.read(path).then(
  (text) => ({ text }),
  (error: NodeJS.ErrnoException) => (REFUSALS.has(error.code ?? "") ? { refused: true } : {}),
);

/**
 * The process `pid`, as `where` places it, or null when it ended or cannot be read. `stat` is read after `io`, so that a process that ended meanwhile shows its end there.
 *
 * @param seams what is read through
 * @param pid the process
 * @param where the scope it was listed in, and the run's unit
 */
async function processOf(seams: ProcSeams, pid: number, where: Where): Promise<RunProcess | null> {
  const dir = join(seams.procRoot, String(pid));
  const [io, cmdline] = await Promise.all([procFile(seams, join(dir, "io")), seams.read(join(dir, "cmdline")).catch(() => "")]);
  const stat = await procFile(seams, join(dir, "stat"));
  if (stat.text !== undefined && ENDED_STATES.test(stat.text)) return null;
  const known = knownProcess({ pid, ...where }, { stat: stat.text, io: io.text, cmdline });
  if (known !== null || seams.keepRefused !== true || (io.refused ?? stat.refused) !== true) return known;
  return unreadProcess({ pid, ...where }, { stat: stat.text, cmdline });
}

/** The process `who` whose `files` were all read, or null. PURE. */
function knownProcess(who: Where & Readonly<{ pid: number }>, files: Readonly<{ stat: string | undefined; io: string | undefined; cmdline: string }>): RunProcess | null {
  const parsed = files.stat === undefined ? null : parseStat(files.stat);
  const disk = files.io === undefined ? null : ioBytesOf(files.io);
  if (parsed === null || disk === null) return null;
  const { comm, ...counted } = parsed;
  return { ...who, ...counted, ...commandLineOf(files.cmdline, comm), diskBytes: disk.read + disk.written, readBytes: disk.read };
}

/** The refused process `who`, with what the `stat` of its `files` still says when that was read, and its command line. PURE. */
function unreadProcess(who: Where & Readonly<{ pid: number }>, files: Readonly<{ stat: string | undefined; cmdline: string }>): RunProcess {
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
  const stat = await seams.read(join(seams.procRoot, String(pid), "stat")).catch(() => null);
  return stat === null ? null : (parseStat(stat)?.started ?? null);
}

/**
 * What a `/proc/<pid>/stat` line says: the command's name, the parent, the CPU ticks (user and system), those of the reaped children and the start time. The name is in parentheses and may hold spaces and parentheses, so the fields are counted from the LAST
 * closing parenthesis. PURE.
 *
 * @param text the line
 */
export function parseStat(text: string): Readonly<{ comm: string; ppid: number; cpuTicks: number; reapedTicks: number; started: number }> | null {
  const open = text.indexOf("(");
  const close = text.lastIndexOf(")");
  if (open === -1 || close < open) return null;
  const fields = text.slice(close + 1).trim().split(/\s+/);
  const [ppid, utime, stime, cutime, cstime, started] = [fields[1], fields[11], fields[12], fields[13], fields[14], fields[19]].map(Number);
  if ([ppid, utime, stime, cutime, cstime, started].some((value) => value === undefined || !Number.isInteger(value))) return null;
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
export function ioBytesOf(text: string): Readonly<{ read: number; written: number }> | null {
  const read = /^read_bytes: (\d+)$/m.exec(text)?.[1];
  const written = /^write_bytes: (\d+)$/m.exec(text)?.[1];
  return read === undefined || written === undefined ? null : { read: Number(read), written: Number(written) };
}
