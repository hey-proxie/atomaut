// @ts-check
/**
 * Which programs force the disk's saves (HEY-487): at each look at a host whose disk is pressed, the threads of the board user's processes that wait for a journal commit (`jbd2_log_wait_commit` in `/proc/<pid>/task/<tid>/wchan`), by
 * program and run. Everything else that touches the file system waits for the same commit, so these are what to look at. A leaf, with `/proc` behind a seam.
 *
 * A CALM HOST IS NOT SCANNED, and two scans never run at once: a look that comes while one runs is skipped. The read is asynchronous and its caller does not wait for it, so the board's loop is not held.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";

import { attemptAsync } from "../../../lib/attempt.ts";
import { RUN_SCOPE } from "../../host-memory/reading.ts";
import { runLabel } from "../../host-memory/words.ts";
import { IO_FULL_MARK } from "../marks/io-full-mark.ts";
import { SAMPLE_MS } from "../sample.ts";
import type { Sample } from "../sample.types.ts";
import type { Counted, ForcedSaveSeams, ForcedSavesRead, KeptScan, ProcessLook, ProgramThreads, Scan, ThreadRead, Waiter } from "./forced-saves.types.ts";

/** How far back the scans are kept: 12 looks, one minute. */
const KEPT_MS = 12 * SAMPLE_MS;

/** Where the kernel says a thread waits for a commit of the journal. */
const COMMIT_WAIT = "jbd2_log_wait_commit";

/** The most `wchan` files read at once: a whole host's threads opened together would run out of file descriptors. */
const THREADS_AT_ONCE = 32;

/** What Node calls its main thread, and so what `/proc/<pid>/comm` says of a Node program. */
const NODE_MAIN_THREAD = "MainThread";

/** The codes of a process or thread that ended while it was read. */
const GONE = new Set(["ENOENT", "ESRCH"]);

/** This machine's reads. */
export const liveForcedSaveSeams = (): ForcedSaveSeams => ({
  list: (directory) => readdir(directory),
  read: (path) => readFile(path, "utf8"),
  ownerOf: async (path) => {
    const { uid } = await stat(path);
    return uid;
  },
  uid: process.getuid?.() ?? -1,
  procRoot: "/proc",
});

export class ForcedSaves {
  readonly #seams: ForcedSaveSeams;
  #kept: readonly KeptScan[] = [];
  #isPressed = false;
  #isScanning = false;

  /**
   * A scanner that reads through `seams`.
   *
   * @param seams what `/proc` is read through
   */
  constructor(seams: ForcedSaveSeams = liveForcedSaveSeams()) {
    this.#seams = seams;
  }

  /**
   * Scan the threads when `sample` shows the disk pressed. Never rejects.
   *
   * @param sample the look at the host
   */
  async onSample(sample: Sample): Promise<void> {
    this.#isPressed = !("unavailable" in sample) && sample.psi.io.full.avg10 >= IO_FULL_MARK;
    this.#kept = this.#kept.filter(({ at }) => at > sample.at - KEPT_MS);
    if (!this.#isPressed || this.#isScanning) return;
    this.#isScanning = true;
    const scan = await scanForcedSaves(this.#seams);
    this.#kept = [...this.#kept, { at: sample.at, scan }];
    this.#isScanning = false;
  }

  /** What the scans of the last minute saw, or undefined on a calm host and before the first scan of a pressed one has ended. */
  read(): ForcedSavesRead | undefined {
    if (!this.#isPressed || this.#kept.length === 0) return undefined;
    return readOf(this.#kept.map(({ scan }) => scan));
  }
}

/** The `scans` added up, the most first; or why nothing could be read, when no waiting thread was seen and a scan could not read. PURE. */
function readOf(scans: readonly Scan[]): ForcedSavesRead {
  const waiters = scans.flatMap((scan) => ("waiters" in scan ? scan.waiters : []));
  const unreadable = scans.find((scan) => "unreadable" in scan);
  if (unreadable !== undefined && waiters.length === 0) return unreadable;
  const programs = [...Map.groupBy(waiters, ({ program }) => program)].map(([program, own]) => programOf(program, own));
  return { waiting: threadsOf(waiters), programs: mostFirst(programs) };
}

/** The `waiters` of `program`, added up by run. PURE. */
function programOf(program: string, waiters: readonly Waiter[]): ProgramThreads {
  const runs = [...Map.groupBy(waiters, ({ run }) => run)].map(([run, own]) => ({ run, threads: threadsOf(own) }));
  return { program, threads: threadsOf(waiters), runs: mostFirst(runs) };
}

const threadsOf = (waiters: readonly Counted[]): number => waiters.reduce((sum, { threads }) => sum + threads, 0);

const mostFirst = <T extends Counted>(entries: readonly T[]): T[] => entries.toSorted((a, b) => b.threads - a.threads);

/** The waiting processes of the board's user now, read through `seams`, one process at a time. Never rejects. */
async function scanForcedSaves(seams: ForcedSaveSeams): Promise<Scan> {
  const listed = await attemptAsync(() => seams.list(seams.procRoot));
  if (!listed.ok) return { unreadable: codeOf(listed.error) };
  const pids = listed.value.filter((name) => /^\d+$/.test(name));
  const looks: ProcessLook[] = [];
  for (const pid of pids) looks.push(await processLook(seams, join(seams.procRoot, pid)));
  return scanOf(looks);
}

/** What the `looks` come to: the waiting processes, or unreadable when something was refused and no waiting thread was seen, since one may wait unread. PURE. */
function scanOf(looks: readonly ProcessLook[]): Scan {
  const waiters = looks.flatMap(({ waiter }) => (waiter === null ? [] : [waiter]));
  const refused = looks.flatMap((look) => look.reads).find((read) => read.refused !== undefined)?.refused;
  return refused !== undefined && waiters.length === 0 ? { unreadable: refused } : { waiters };
}

/** What the process at `directory`, read through `seams`, waits in, and its name and run when a thread of it waits for the commit. */
async function processLook(seams: ForcedSaveSeams, directory: string): Promise<ProcessLook> {
  const reads = await threadsIn(seams, directory);
  const waiting = reads.filter(({ waits }) => waits === true).length;
  return { reads, waiter: waiting === 0 ? null : await waiterOf(seams, directory, waiting) };
}

/** What each thread of the process at `directory`, read through `seams`, waits in; none for a process of another user, or one that ended. A process or thread list that is refused is one refused read. */
async function threadsIn(seams: ForcedSaveSeams, directory: string): Promise<ThreadRead[]> {
  const owner = await attemptAsync(() => seams.ownerOf(directory));
  if (!owner.ok) return refusalOf(owner.error);
  if (owner.value !== seams.uid) return [];
  const listed = await attemptAsync(() => seams.list(join(directory, "task")));
  if (!listed.ok) return refusalOf(listed.error);
  return waitReads(seams, join(directory, "task"), listed.value);
}

/** What each of the `threads` listed in `tasks`, read through `seams`, waits in, a few read at a time. */
async function waitReads(seams: ForcedSaveSeams, tasks: string, threads: readonly string[]): Promise<ThreadRead[]> {
  const reads: ThreadRead[] = [];
  for (let from = 0; from < threads.length; from += THREADS_AT_ONCE) {
    const batch = threads.slice(from, from + THREADS_AT_ONCE);
    reads.push(...(await Promise.all(batch.map((thread) => threadRead(seams, join(tasks, thread, "wchan"))))));
  }
  return reads;
}

async function threadRead(seams: ForcedSaveSeams, wchanPath: string): Promise<ThreadRead> {
  const read = await attemptAsync(() => seams.read(wchanPath));
  if (read.ok) return { waits: read.value.trim() === COMMIT_WAIT };
  return refusalOf(read.error)[0] ?? {};
}

/** The refused read that the failure `error` comes to, or none when the process or thread it was for had ended. PURE. */
function refusalOf(error: unknown): ThreadRead[] {
  const code = codeOf(error);
  return GONE.has(code) ? [] : [{ refused: code }];
}

/** The process at `directory`, read through `seams`, `threads` of which wait: its program's name and its run. */
async function waiterOf(seams: ForcedSaveSeams, directory: string, threads: number): Promise<Waiter> {
  const [program, cgroup] = await Promise.all([programAt(seams, directory), attemptAsync(() => seams.read(join(directory, "cgroup")))]);
  return { program, run: cgroup.ok ? runOf(cgroup.value) : null, threads };
}

/** The name of the program of the process at `directory`, read through `seams`: its `comm`, or for a Node program the file it was started from. */
async function programAt(seams: ForcedSaveSeams, directory: string): Promise<string> {
  const comm = await attemptAsync(() => seams.read(join(directory, "comm")));
  if (!comm.ok) return "a program that ended";
  const name = comm.value.trim();
  return name === NODE_MAIN_THREAD ? startedAs(seams, directory, name) : name;
}

/** The name of the file the process at `directory`, read through `seams`, was started as, or `otherwise` when its command line cannot be read or is empty. */
async function startedAs(seams: ForcedSaveSeams, directory: string, otherwise: string): Promise<string> {
  const cmdline = await attemptAsync(() => seams.read(join(directory, "cmdline")));
  const [file] = cmdline.ok ? cmdline.value.split("\0", 1) : [];
  return file ? basename(file) : otherwise;
}

/** The run a `/proc/<pid>/cgroup` text, `cgroup`, places a process in, by its ticket's key or unit, or null for one outside every run. PURE. */
function runOf(cgroup: string): string | null {
  const unit = cgroup.trim().split("/").map((name) => RUN_SCOPE.exec(name)?.[1]).find((found) => found !== undefined);
  return unit === undefined ? null : runLabel({ unit });
}

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? String(error);
