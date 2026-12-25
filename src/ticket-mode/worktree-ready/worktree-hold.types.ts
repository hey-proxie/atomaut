import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** Why the tree at a path is held, or null when this hold has nothing to say about it. */
export type TicketHold = (path: string) => string | null;

/** The queue's entries, or why they could not be read. "Could not read" is never "no entries". */
export type QueueRead = Readonly<{ entries: readonly Entry[] }> | Readonly<{ unreadable: string }>;

/** When a ticket is over: the tracker states `settled` it ends in, and `isLive`, whether an entry's run is running. */
export type Rules = Readonly<{ settled: ReadonlySet<string>; isLive: (entry: Entry) => boolean }>;

/** Where the hold is read: the root the worktrees are made under, and the board's queue file. */
export type HoldLocation = Readonly<{ worktreeRoot: string; queuePath: string }>;

/** The queue file as its JSON reads, before its entries are checked to name their tickets. */
export type RawQueueFile = { entries?: unknown };
