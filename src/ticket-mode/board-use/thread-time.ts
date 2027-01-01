// @ts-check
/**
 * The processor time of the board's own threads by kind (HEY-677), from `/proc/<pid>/task/*\/stat`. A thread that ends takes its count with it, so each read adds what every thread used since the read before:
 * what a thread used after its last read, and a thread that lived between two reads, are not counted.
 */
import { readdir, readFile } from "node:fs/promises";

import type { ThreadKind, ThreadSeams, ThreadStat, ThreadTimes } from "./board-use.types.ts";

/** The kernel counts a thread's time in ticks of 10 ms. */
const TICKS_PER_SECOND = 100;
/** Where `utime`, `stime` and `starttime` are among the fields that follow the name in `stat`. */
const USER_FIELD = 11;
const SYSTEM_FIELD = 12;
const STARTED_FIELD = 19;

/** The kind of each thread name Node 24 gives. */
const KINDS: ReadonlyMap<string, ThreadKind> = new Map([
  ["V8Worker", "v8"], ["DelayedTaskSche", "v8"], ["libuv-worker", "libuv"], ["WorkerThread", "worker"], ["v8:ProfEvntProc", "profiler"],
]);

/** This machine's reads. */
export const liveThreadSeams = (): ThreadSeams => ({ list: (directory) => readdir(directory), read: (path) => readFile(path, "utf8"), pid: process.pid });

/**
 * The times of the threads read through `seams`.
 * @param seams what the threads are read through
 */
export function threadTimes(seams: ThreadSeams): ThreadTimes {
  const totals = new Map<ThreadKind, number>();
  let last = new Map<string, number>();
  const add = (threads: readonly ThreadStat[]): void => {
    for (const { id, name, ticks } of threads) {
      const kind = id.startsWith(`${seams.pid}:`) ? "main" : (KINDS.get(name) ?? "other");
      totals.set(kind, (totals.get(kind) ?? 0) + ticks - (last.get(id) ?? 0));
    }
    last = new Map(threads.map(({ id, ticks }) => [id, ticks]));
  };
  return { look: async () => add(await readThreads(seams)), seconds: () => Object.fromEntries(totals.entries().map(([kind, ticks]) => [kind, ticks / TICKS_PER_SECOND])) };
}

/** Every thread that can be read through `seams`: none where there is no `/proc`, and one that ends while it is read is left out. */
async function readThreads(seams: ThreadSeams): Promise<ThreadStat[]> {
  try {
    return await listedThreads(seams, `/proc/${seams.pid}/task`);
  } catch {
    return [];
  }
}

async function listedThreads(seams: ThreadSeams, tasks: string): Promise<ThreadStat[]> {
  const ids = await seams.list(tasks);
  const read = await Promise.all(ids.map((id) => readThread(seams, `${tasks}/${id}/stat`, id)));
  return read.filter((thread) => thread !== null);
}

async function readThread(seams: ThreadSeams, path: string, id: string): Promise<ThreadStat | null> {
  try {
    return threadOf(id, await seams.read(path));
  } catch {
    return null;
  }
}

/** The thread `id` as the text of its `stat` file says. Its start time is part of its id, so that an id used again is a new thread. PURE. */
function threadOf(id: string, stat: string): ThreadStat {
  const close = stat.lastIndexOf(")");
  const fields = stat.slice(close + 2).split(" ");
  const ticks = Number(fields[USER_FIELD]) + Number(fields[SYSTEM_FIELD]);
  return { id: `${id}:${fields[STARTED_FIELD]}`, name: stat.slice(stat.indexOf("(") + 1, close), ticks };
}
