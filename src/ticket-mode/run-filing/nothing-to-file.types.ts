import type { PoolContext } from "../pool/pool-context.types.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";

/** What a writer run that found nothing to file said (HEY-555): why, and the existing tickets that fixed the defect or already ask for the work. */
export type NothingToFile = Readonly<{ reason: string; tickets: readonly string[] }>;

/** A run that ends with nothing to file: what it said, and the pool's way to close its workspace. */
export type NothingEnding = Readonly<{ run: WriterRun; found: NothingToFile; close: (context: PoolContext, run: WriterRun) => void }>;

/** An ended request and what it found. */
export type Ended = Readonly<{ run: WriterRun; found: NothingToFile }>;

/** Who is told of an ended request, and when. */
export type Telling = Readonly<{ askers: readonly string[]; now: number }>;
