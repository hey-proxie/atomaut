import type { ItemRef } from "../ticket-port/port.ts";
import type { StateChange } from "../ticket-port/port.types.ts";

/** What a lease request says: the run asking for the lease, and when */
export type LeaseRequest = { runId: string; nowMs: number };

/** The lease file's text, and the run and time it is replaced for */
export type LeaseReplacement = { body: string; runId: string; nowMs: number };

/** What a lease file holds: the run that took it and when */
export type LeaseRecord = { runId: string; at: number };

/** Taking a lease either succeeds, naming the lease, or says another run holds it */
export type LeaseResult = Readonly<{ held: false; leaseId: string }> | Readonly<{ held: true; by: string }>;

/** The work done while a lock is held, and what it answers */
export type UnderLockWork<T> = () => T;

export type ApplyInput = Readonly<{
  ref: ItemRef;
  /** The instant the brief was read, ISO: an item with an event after it has changed since. */
  sinceAt: string;
  /** The answers the question allowed. */
  allowed: readonly string[];
  decision: Readonly<{ answer: string; text: string; kind: string }>;
  role: string;
  runId: string;
  /** What the caller's class says this answer means; this module applies it and does not choose it. */
  actions: StateChange;
}>;

export type ApplyResult =
  | Readonly<{ outcome: "applied"; commentId: string; changed: boolean; actions: StateChange }>
  | Readonly<{ outcome: "unreadable" }>
  | Readonly<{ outcome: "stale"; newestAt: string }>
  | Readonly<{ outcome: "refused"; answer: string; allowed: readonly string[] }>;
