import type { mkdirSync, writeFileSync } from "node:fs";

/** A queued order as the fold reads it: its id, the session it is for, its text, when it was queued, and its declarations. */
export type HandoffEntry = { id: string; session: string; prompt: string; queuedAt: number; decision?: boolean; fyi?: boolean; };

/** A queued order as the fold keeps it, before it is read back out. */
export type QueuedLine = HandoffEntry;

/** One target's standing in the queue: how many orders wait, the oldest wait, how many are stale and how many ask for an answer. */
export type BacklogRow = { session: string; waiting: number; oldestMs: number; stale: number; decisions: number; };

/** The part of a queued order that the backlog reads: its session, when it was queued, and whether it asks for an answer. */
export type BacklogHandoff = { session: string; queuedAt?: number; decision?: boolean; };

/** The fields of an order a caller queues: its session, its text, and how it is written. */
export type QueueHandoffOptions = {
  session: string; prompt: string; decision?: boolean; fyi?: boolean; now?: number; resume?: boolean;
  write?: typeof writeFileSync; mkdir?: typeof mkdirSync;
};

/** The options of a drop: the file writer and the time, both optional. */
export type DropHandoffOptions = { write?: typeof writeFileSync; now?: number; };

/** A roster entry as the queue reads it: its name, its role, and its family when it is a spare instance's. */
export type RosterEntry = { name: string, role: string, family?: object };

/** Reads a file's text, as `readFileSync` does with an encoding. */
export type FileReader = (path: string, encoding: BufferEncoding) => unknown;

/** The fields an order must carry to be queued: its id, session and prompt, each of which must be a string. */
export type QueuedFields = { id?: unknown; session?: unknown; prompt?: unknown; };

/** The roster file, whose `live` entries are the sessions that are running. */
export type RosterFile = { live: RosterEntry[] };

/** The fields a queue line or a queued order is asked for, whatever it is: a declared decision, or the id it retires. */
export type QueueLineRead = { decision?: unknown; delivered?: unknown; dropped?: unknown } | null;
