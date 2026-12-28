import type { Dirent } from "node:fs";

import type { BatchLister } from "./inode-order.types.ts";
import type { NodesInUse } from "./nodes-in-use.types.ts";
import type { Pace } from "./pace.ts";
import type { Pacing } from "./pace.types.ts";
import type { Tally } from "./tally.ts";

/** One entry of a folder of the cache, as the directory stream reads it */
export type Entry = Pick<Dirent, "name" | "isDirectory">;

/** A directory read one entry at a time. */
export type EntryStream = Readonly<{ readSync: () => Entry | null; closeSync: () => void }>;

/** A used folder that was renamed because its index was over the limit: its name before the rename. */
export type SetAsideFolder = Readonly<{ folder: string; indexBytes: number }>;

/** What one pass over the cache is asked: its root, the host's facts and the limits of this run */
export type SweepOptions = Readonly<{
  root: string;
  uid: number;
  nodes: () => NodesInUse;
  /** Lists a batch of a set-aside folder with its inode numbers; `python3` where this is not given. */
  listBatch?: BatchLister;
  /** Writes one line to the run's output at once. */
  say: (line: string) => void;
  pace: Pace;
  now: number;
  /** Entries and unused folders from before this are the pile. */
  pileBefore: number;
  /** Whether this run may remove at all: the timer's does, a listing does not. */
  mode: "pass" | "listing";
  /** Whether the person allows the pile to go. Asked at each removal of it, so taking it back stops a run. */
  mayClearPile: () => boolean;
  /** False where the mount records no reads (`noatime`). */
  readsRecorded: boolean;
  openDir?: (path: string) => EntryStream;
  /** The size of the index of the folder at a path; its own size where this is not given. */
  indexBytes?: (path: string) => number;
  /** Keeps what was just set aside, before any of it is removed. */
  recordSetAside: (aside: SetAsideFolder) => void;
}>;

/** A pass over the cache: its options and what it has found so far */
export type Pass = Readonly<{
  options: SweepOptions;
  tally: Tally;
  /** How its removals are paced where not as entries that go by age are: set while a set-aside folder is emptied. */
  pacing?: Pacing;
}>;

/** Takes one entry of a folder */
export type EntryTaker = (entry: Entry) => void;
