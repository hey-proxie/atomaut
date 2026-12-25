import type { Answer, Body, LogLine } from "./index.types.ts";

/** What the keeper is built with: where the writes are saved, the route it runs, and its timings. */
export type KeeperDependencies = Readonly<{
  /** Where the kept writes are saved. */
  path: string;
  /** Run the route a POST to `path` names. */
  run: (path: string, body: Body) => Promise<Answer>;
  now?: () => number;
  log?: LogLine;
  waitsMs?: readonly number[];
  giveUpMs?: number;
  heldMs?: number;
  searchPauseMs?: number;
}>;

/** The keeper: answers a write in time, and takes up again the writes a stopped board had accepted. */
export type Keeper = Readonly<{
  /** Answer a POST to `path` within `withinMs`; undefined for a route that is not a write this keeps to a time. */
  answer: (path: string, body: Body, withinMs: number) => Promise<Answer> | undefined;
  /** Take up again the writes a stopped board had accepted and not finished. */
  resume: () => void;
}>;

/** A route's body that may carry an `error`, as a failed answer does. */
export type OptionalErrorBody = { error?: unknown };

/** The fields of a queue's view that the keeper reads: its entries, and the choices recorded for them. */
export type QueueViewBody = { entries?: unknown; choices?: unknown };

/** A recorded choice, named by the ticket `key` it is for. */
export type KeyedChoice = { key?: string };

/** A queue entry, with the ticket it is for. */
export type QueueEntryBody = { ticket?: { key?: string } };

/** The `notYet` sentence of a 202 answer. */
export type NotYetBody = { notYet: string };

/** The `error` of a failed answer, as a test reads it. */
export type ErrorBody = { error: string };
