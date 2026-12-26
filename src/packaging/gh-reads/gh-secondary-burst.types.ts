import type { PoolLeftOf, QueuedCall } from "../../gh-ledger/retry-queue.types.ts";

/** The headers a test's stub answers the wrapper's probe with. */
export type RefusingHostInput = { headers: string };

/** A step a test runs, with nothing to give back. */
export type RunStep = () => void;

/** What the pool-reading check is given: the reader, the queued call, the config directory, what `gh` was asked, and what makes it answer nothing from then on. */
export type PoolReadingsInput = { reading: PoolLeftOf; call: QueuedCall; cfg: string; asked: string[]; fallSilent: RunStep };

/** What the no-reading check is given: the reader, the queued call, and the calls asked. */
export type NoReadingInput = { reading: PoolLeftOf; call: QueuedCall; asked: string[][] };

/** The pacing variables of one clock check: the seed, and the variables the wrapper runs with. */
export type StartsAfterOptions = { seed?: string; extra?: Record<string, string> };

/** One call through the wrapper, resolved with its exit code. */
export type OneCall = () => Promise<number | null>;
