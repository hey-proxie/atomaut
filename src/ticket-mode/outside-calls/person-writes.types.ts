import { type AsyncLocalStorage } from "node:async_hooks";

/** The person's writes under way, which Linear calls wait behind. */
export type PersonWrites = Readonly<{
  /** Run `route`, the answer to a request of `method` and `path`, as a person's write when it is one. */
  during: <T>(request: Readonly<{ method: string; path: string }>, route: () => Promise<T>) => Promise<T>;
  /** Whether the call being made now is part of a person's write. */
  ahead: () => boolean;
  /** Resolves when a call being made now may start: at once inside a write or with none under way, else when the last one ends or the limit passes. */
  turn: () => Promise<void>;
  /** Start `work` that outlives the route asking for it, as background work even from inside a write. */
  background: (work: () => void) => void;
}>;

/** The scope a person's write holds while it runs. */
export type Scope = AsyncLocalStorage<{ over: boolean }>;

/** Ends a test's person write and waits until it is over. */
/** A function that is called and answers with a value. */
export type Note<T> = () => T;

export type EndWrite = () => Promise<void>;

/** Gives a hold back, with nothing to return. */
export type Release = () => void;

/** Whether a person's write is over. */
export type WriteState = { over: boolean };

/** An async piece of work that resolves to its answer. */
export type Route<T> = () => Promise<T>;
