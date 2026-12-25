/**
 * module: the board's queue as another process reads it (HEY-274, ADR 0024) -- `update`, `doctor`, `ticket:card`, `ticket:capture` and the scripts, which look and never write
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { emptyQueue, queueAsRead } from "./queue.ts";
import type { SavedQueue } from "./queue.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { QueueDatabase } from "./database.ts";
import { DATABASE_FILE, isInDatabase } from "./outside-file.ts";

/**
 * The whole queue of the board whose `queue.json` is at `path`, as of its last save: from the database that file names, or from the file itself when an older release wrote it. Empty, with `max` workers, when there is no file. Writes nothing, and
 * THROWS when it cannot be read.
 *
 * @param path the board's `queue.json`
 * @param max the workers a queue that names none has
 */
export function readQueueAt(path: string, max: number): Queue {
  if (!existsSync(path)) return emptyQueue(max);
  const parsed = JSON.parse(readFileSync(path, "utf8")) as SavedQueue;
  const databasePath = join(dirname(path), DATABASE_FILE);
  return queueAsRead(isInDatabase(parsed) ? databaseQueue(databasePath) : parsed, max);
}

/** What the database at `path` holds. THROWS when there is none. */
function databaseQueue(path: string): SavedQueue {
  const database = openedToRead(path);
  // eslint-disable-next-line unicorn/prefer-dispose -- QueueDatabase has no Symbol.dispose, and adding one belongs to database.ts, which another chunk owns
  try {
    return database.read();
  } finally {
    database.close();
  }
}

function openedToRead(path: string): QueueDatabase {
  if (!existsSync(path)) throw new Error(`queue.json says the board's state is in ${path}, which is not there: a copy of queue.json alone does not hold it`);
  return QueueDatabase.openToRead(path);
}
