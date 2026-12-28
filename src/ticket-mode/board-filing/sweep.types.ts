import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { createFakeTracker } from "../../plugins/fakes/tracker.ts";

/** A calls log of the writes the filer made to the tracker, beside the fake's own record. */
export type Calls = { created: string[]; moved: string[]; links: string[] };

/** What a test needs of a board to run its passes. */
export type Passes = Readonly<{ pass: () => Promise<void>; advance: (ms: number) => void }>;

/** What a test changes of its board: the filing settings, the keys of the runs on the queue, and the tracker's source. */
export type Options = Readonly<{ filing?: Partial<{ afterHours: number; dailyCap: number }>; entries?: readonly string[]; over?: (tracker: ReturnType<typeof createFakeTracker>) => Partial<TicketSource> }>;

/** One pass of a board, as a test runs it. */
export type RunPass = () => Promise<void>;
