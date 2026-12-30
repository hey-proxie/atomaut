import type { PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What a talk batch starts from: the pool, the batch's first run, the runs begun, the openings it waits for, and the queue's store. */
export type TalkBatchStart = Readonly<{ ctx: PoolContext; entry: Entry; begun: Set<string>; opening: Promise<void>[]; store: PoolContext["store"] }>;

/** A talk session's place, and the saved session it resumes. */
export type TalkPlace = Readonly<{ place: RunPlace; resume: string }>;

/** The files of a run that are written when they are missing: the pool, the run, its ticket keys, and its place. */
export type MissingRunFiles = Readonly<{ ctx: PoolContext; entry: Entry; keys: string[]; place: RunPlace }>;

/** The pool's clock: the time now, in ms. */
export type PoolClock = () => number;
