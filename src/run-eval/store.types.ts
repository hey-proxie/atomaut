import type { KeySetting } from "./key.types.ts";
import type { TicketResult } from "./score-table.types.ts";

/** Why a run stopped before its set's end: the token cap was reached with tickets still to start. */
export type Stopped = Readonly<{ ran: number; of: number; tokens: number; cap: number; notStarted: readonly string[] }>;

/** A stored run of a set. */
export type StoredRun = Readonly<{
  v: 1;
  set: string;
  sha: string;
  dirty: boolean;
  key: KeySetting | null;
  model: string;
  effort: string;
  /** When the run finished, in milliseconds since the epoch. */
  at: number;
  stopped: Stopped | null;
  results: readonly TicketResult[];
}>;

/** The commit an eval runs from, which names its stored results, and whether its checkout had uncommitted changes, tracked or not. */
export type Revision = Readonly<{ sha: string; dirty: boolean }>;

/** The options a run's file is named with: the revision it ran from and its key, when the key was on. */
export type RunPathOptions = { revision: Revision; key: KeySetting | null };

/** A run ref as parsed from its file name: the commit, whether the checkout was dirty, and the key's name when one was on. */
export type ParsedRef = { sha: string; dirty: boolean; key: string | null };

/** The options a run is started with: the key it is run under, when one is on, and whether its checkout counts as dirty. */
export type RunOptions = { key?: KeySetting | null; dirty?: boolean };
