import type { SavedQueue } from "./queue.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** The tables, each of a key and its JSON. `board` holds the queue's other fields by name, and the tickets' order. */
export type Table = "live_tickets" | "finished_tickets" | "run_log" | "ci_spend" | "board";

/** Rows by key, each with the value its JSON is made of. */
export type Rows = ReadonlyMap<string, unknown>;

/** Checks the queue as it reads back from a database, and throws when it is not right. */
export type SavedQueueCheck = (saved: SavedQueue) => void;

/** Writes the queue whole, for an older release to read. */
export type SavedQueueWriter = (saved: SavedQueue) => void;

/** One row of a table as it is read: its key, and the JSON of its value. */
export type KeyValueRow = {
  key: string;
  value: string;
};

/** The one column a database's schema version is read from. */
export type VersionRow = {
  user_version: number;
};

/** The work done between the begin and the commit of a transaction. */
export type TransactionWork = () => void;

/** Tells whether an entry is kept in a table. */
export type EntryFilter = (entry: Entry) => boolean;

/** What the checkpoint thread is started with. */
export type CheckpointData = Readonly<{ path: string; limit: number }>;

/** Where the board says a failed checkpoint thread, and `null` while none was asked for. */
export interface Checkpoints {
  say: ((line: string) => void) | null;
  limit: number;
}

/** Who checkpoints a database. */
export type Checkpointing = "here" | "elsewhere";

/** What a checkpoint pragma answers: the pages the log holds. */
export type CheckpointRow = { log: number };
