import type { PoolLeftOf, QueuedCall } from "../../gh-ledger/retry-queue.types.ts";

/** The headers a test's stub answers the wrapper's probe with. */
export type RefusingHostInput = { headers: string };

/** The paths of a test's fake `gh`: its directory, the log of its calls, and the answer it gives. */
export type FakeGhPaths = { bin: string; log: string; answer: string };

/** A step a test runs, with nothing to give back. */
export type RunStep = () => void;

/** Undoes a change a test made, such as putting a directory on the path. */
export type Restore = () => void;

/** What the pool-reading check is given: the reader, the queued call, the config directory, the log, and the answer. */
export type PoolReadingsInput = { reading: PoolLeftOf; call: QueuedCall; cfg: string; log: string; answer: string };

/** What the no-reading check is given: the reader, the queued call, and the calls asked. */
export type NoReadingInput = { reading: PoolLeftOf; call: QueuedCall; asked: string[][] };

/** The pacing variables of one clock check: the seed, and the variables the wrapper runs with. */
export type StartsAfterOptions = { seed?: string; extra?: Record<string, string> };
