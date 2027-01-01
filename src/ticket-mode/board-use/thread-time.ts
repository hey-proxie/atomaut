// @ts-check
/**
 * The processor time of the board's own threads by kind (HEY-677), from `/proc/<pid>/task/*\/stat`. A thread that ends takes its count with it, so each read adds what every thread used since the read before:
 * what a thread used after its last read, and a thread that lived between two reads, are not counted.
 */
import { readdir, readFile } from "node:fs/promises";

import type { Counter, Listed, Seen, ThreadKind, ThreadSeams, ThreadStat, ThreadTimes } from "./board-use.types.ts";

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
 * The times of the threads read through `seams`. What cannot be read keeps what it had at the last read, so it is not counted again when it can.
 * @param seams what the threads are read through
 */
export function threadTimes(seams: ThreadSeams): ThreadTimes {
  const counted: Counter = { totals: new Map(), last: new Map() };
  const seconds = () => Object.fromEntries(counted.totals.entries().map(([kind, ticks]) => [kind, ticks / TICKS_PER_SECOND]));
  return { look: oneAtATime(() => readInto(counted, seams)), seconds };
}

/** `look`, doing nothing while an earlier one is under way, so that an older reading never follows a newer one. */
function oneAtATime(look: () => Promise<void>): () => Promise<void> {
  let isLooking = false;
  const guarded = async (): Promise<void> => {
    try {
      await look();
    } finally {
      isLooking = false;
    }
  };
  return async () => {
    if (isLooking) return;
    isLooking = true;
    await guarded();
  };
}

/** Add what every thread read through `seams` used since the last read to `counted`. Where the threads cannot be listed, as with no `/proc`, nothing changes. */
async function readInto(counted: Counter, seams: ThreadSeams): Promise<void> {
  const tasks = `/proc/${seams.pid}/task`;
  const ids = await listed(seams, tasks);
  if (ids === null) return;
  const read = await Promise.all(ids.map((id) => readThread(seams, `${tasks}/${id}/stat`, id)));
  const now = new Map<string, Seen>();
  for (const [index, id] of ids.entries()) add(counted, { id, thread: read[index], pid: seams.pid }, now);
  Object.assign(counted, { last: now });
}

async function listed(seams: ThreadSeams, tasks: string): Promise<readonly string[] | null> {
  try {
    return await seams.list(tasks);
  } catch {
    return null;
  }
}

async function readThread(seams: ThreadSeams, path: string, id: string): Promise<ThreadStat | null> {
  try {
    return threadOf(id, await seams.read(path));
  } catch {
    return null;
  }
}

/** Add one listed thread's new time to `counted`, and note in `now` what it had used: `id` is its listed id, `thread` what was read of it, and `pid` the board's, whose own thread is the main one. */
function add(counted: Counter, { id, thread, pid }: Listed, now: Map<string, Seen>): void {
  const before = counted.last.get(id);
  if (thread === null) {
    if (before !== undefined) now.set(id, before);
    return;
  }
  const kind = Number(id) === pid ? "main" : (KINDS.get(thread.name) ?? "other");
  const used = thread.ticks - (before?.started === thread.started ? before.ticks : 0);
  counted.totals.set(kind, (counted.totals.get(kind) ?? 0) + used);
  now.set(id, { started: thread.started, ticks: thread.ticks });
}

/** The thread `id` as the text of its `stat` file says. PURE. */
function threadOf(id: string, stat: string): ThreadStat {
  const close = stat.lastIndexOf(")");
  const fields = stat.slice(close + 2).split(" ");
  const ticks = Number(fields[USER_FIELD]) + Number(fields[SYSTEM_FIELD]);
  return { id, started: fields[STARTED_FIELD], name: stat.slice(stat.indexOf("(") + 1, close), ticks };
}
