/**
 * What the slot folder and `/proc` say of the suite slots now (HEY-506). Every read is asynchronous: the board's thread must not wait on them.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { slotNumbersIn } from "../../suite-slots/suite-slot-record.ts";
import { lockedInodes } from "../../suite-slots/suite-slot-record/lock-table.ts";
import { startTimeIn } from "../../suite-slots/suite-slot-record/proc-stat.ts";
import { lockFileOf, WAITING_PREFIX } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { holderOf, waitingOf } from "../../suite-slots/suite-slot-record/slot-records.ts";
import type { SlotReading, SlotsReading } from "./figures.types.ts";
import type { SlotRead, WaiterRead } from "./reads.types.ts";

/** `utime`, `stime`, `cutime` and `cstime` among the fields of `stat` after `(comm)`. */
const FIRST_CPU_FIELD = 11;
const AFTER_CPU_FIELDS = 15;

/** The holders and the waiters of the slots of `directory`, with the processes read under `procDirectory`, beside `total`, how many suites the host's cores hold. */
export async function readSlots(directory: string, total: number, procDirectory = "/proc"): Promise<SlotsReading> {
  const locks = await textOf(join(procDirectory, "locks"));
  const locked = lockedInodes(locks);
  const numbers = slotNumbersIn(directory);
  const each = await Promise.all(numbers.map((slot) => readSlot({ directory, slot, locked, procDirectory })));
  return { total, numbers, holders: each.flat(), waits: await countWaiters(directory, procDirectory) };
}

/** The text of `path`, or nothing for a process or a file that is gone. */
async function textOf(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

/** The holder of `slot` of `directory`, or none for one whose lock file is not among the `locked` inodes; its processes are read under `procDirectory`. */
async function readSlot({ directory, slot, locked, procDirectory }: SlotRead): Promise<SlotReading[]> {
  const file = lockFileOf(directory, slot);
  const inode = await inodeOf(file);
  if (inode === null || !locked.has(inode)) return [];
  const record = await textOf(file);
  const { pid, since } = holderOf(slot, record);
  return pid === null || since === null ? [] : [{ slot, pid, since, ticks: await treeTicks(pid, procDirectory) }];
}

/** The inode of the file at `path`, or null when it is not there. */
async function inodeOf(path: string): Promise<string | null> {
  try {
    const found = await stat(path);
    return String(found.ino);
  } catch {
    return null;
  }
}

/** The CPU ticks of `pid` under `procDirectory` and of all it started, ended children included. */
async function treeTicks(pid: number, procDirectory: string): Promise<number> {
  const root = join(procDirectory, String(pid));
  const own = await ownTicks(root);
  const children = await childrenOf(root);
  const theirs = await Promise.all(children.map((child) => treeTicks(child, procDirectory)));
  return theirs.reduce((sum, ticks) => sum + ticks, own);
}

async function ownTicks(root: string): Promise<number> {
  const text = await textOf(join(root, "stat"));
  const fields = text.slice(text.lastIndexOf(")") + 2).split(" ", AFTER_CPU_FIELDS);
  return fields.slice(FIRST_CPU_FIELD).reduce((sum, ticks) => sum + Number(ticks), 0);
}

async function childrenOf(root: string): Promise<number[]> {
  const tasks = await namesIn(join(root, "task"));
  const lists = await Promise.all(tasks.map((task) => textOf(join(root, "task", task, "children"))));
  return lists.flatMap((list) => list.split(" ").filter(Boolean).map(Number));
}

/** The names in the folder `path`, none for one that is gone. */
async function namesIn(path: string): Promise<string[]> {
  try {
    return await readdir(path);
  } catch {
    return [];
  }
}

/** How many records of a waiter in `directory` are of a process that is still there under `procDirectory`. */
async function countWaiters(directory: string, procDirectory: string): Promise<number> {
  const names = await namesIn(directory);
  const waiters = names.filter((name) => name.startsWith(WAITING_PREFIX));
  const live = await Promise.all(waiters.map((name) => isLiveWaiter({ directory, name, procDirectory })));
  return live.filter(Boolean).length;
}

async function isLiveWaiter({ directory, name, procDirectory }: WaiterRead): Promise<boolean> {
  const record = await textOf(join(directory, name));
  const [waiting] = waitingOf(name, record);
  if (waiting === undefined) return false;
  const running = await textOf(join(procDirectory, String(waiting.pid), "stat"));
  return startTimeIn(running) === waiting.startTime;
}
