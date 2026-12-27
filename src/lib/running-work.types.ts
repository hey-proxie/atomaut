/** The types of running-work.ts. */

/** The work under way by what it is for: a `Map`, or a `WeakMap` where the key is an object. */
export type RunningWork<Key, Work> = {
  get: (key: Key) => Work | undefined;
  set: (key: Key, work: Work) => unknown;
  delete: (key: Key) => unknown;
};

/** What the end of some work sets free. */
export type EndHandler = () => Promise<void> | void;

/** Starts some work and gives back its promise. */
export type WorkStart<T> = () => Promise<T>;
