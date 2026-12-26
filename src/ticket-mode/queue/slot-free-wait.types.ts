/** What `slot-free-wait.ts` reads of a run. Types only. */

/** As much of a run as says whether it holds a slot: a queue's entry and the list's `ViewEntry` both are one. `reason` is named so that TypeScript accepts a `ViewEntry`, whose note does not name `slotFreedAt`. */
export type MarkedRun = Readonly<{ working?: Readonly<{ reason: string; slotFreedAt?: number }> }>;
