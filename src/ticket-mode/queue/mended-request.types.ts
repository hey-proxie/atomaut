/** What the retry of a failed new-ticket request came to, when it mended it (HEY-691). Types only. */
import type { NothingToFile } from "../run-filing/nothing-to-file.types.ts";
import type { AfterWriting } from "./queue-after-writing.types.ts";
import type { WriterRun, WriterTicket } from "./queue-entries-and-outcomes.ts";

/** The result of the retry that mended a request: the retry's id, and what it ended with. */
export type MendedResult = Readonly<{ by: string; tickets: readonly WriterTicket[]; afterWriting?: AfterWriting; nothingToFile?: NothingToFile }>;

/** A new-ticket request with what this reading keeps on it once a retry has left the board. */
export type MendableRun = WriterRun & Readonly<{
  /** What the retry that mended this failed request came to, written when that retry left the board: until then it is read from the retry. */
  mended?: MendedResult;
  /** The request that the retry this one retries was itself a retry of, once that retry has left the board. A request is retried at most twice in a row, so there is only ever one. */
  retriedBefore?: string;
}>;

/** A request as the board sends it: without what is kept only to read it, and naming the retry that mended it. */
export type ShownRun<Run extends MendableRun> = Omit<Run, "startedFrom" | "boardRecords" | "mended" | "retriedBefore"> & Readonly<{ mendedBy?: string }>;

/** Whether a request stays on the board. */
export type IsKept = (run: MendableRun) => boolean;
