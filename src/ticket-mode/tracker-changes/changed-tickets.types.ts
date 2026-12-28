import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { TicketText } from "../../plugins/contracts/tracker-records.types.ts";
import type { TextsRead } from "../start-order/follow-priority.types.ts";
export type Reads = { changedSince: number[]; stateTypes: string[][]; texts: string[][] };

export /** What was read of the tickets, by key. A full read starts a new one, so a slower read of before it cannot write into it. */
type Held = Readonly<{ states: Map<string, string>; texts: Map<string, TicketText> }>;

/** The reads of one refresh, each undefined where the tracker has none of its kind. */
export type TrackerPass = Readonly<{
  states: TicketSource["stateTypes"];
  /** Reads the unfinished runs' tickets whether or not they changed, since a change of priority is not shown to move `updatedAt`. */
  texts: TextsRead | undefined;
  /** Moves the time the next query asks from on to this refresh's start, unless the query or a read it caused failed. */
  finish: () => void;
}>;

export type Reading<T> = Readonly<{
  held: Map<string, T>;
  updatedAt: ReadonlyMap<string, string>;
  read: (keys: readonly string[]) => Promise<ReadonlyMap<string, T>>;
  failed: () => void;
  always?: ReadonlySet<string>;
}>;

/** The options of a fake tracker ticket. */
export type FakeTicketOptions = { isPlainFinished?: boolean };

/** The reads a test runs while a refresh is under way. */
export type DuringHooks = { texts?: () => Promise<void> };

/** What a tracker-changes memory holds: the held tickets and the last update time of each. */
export type TicketMemoryState = { held: Held; updatedAt: ReadonlyMap<string, string> };

/** When a tracker pass began, and whether the tracker was asked what changed. */
export type PassStart = { startedAt: number; isQueried: boolean };

/** What keeping a held value of one ticket needs: the held map, the key, the value and whether it is current. */
export type KeepInput<T> = { held: Map<string, T>; key: string; value: T | undefined; isCurrent: boolean };
