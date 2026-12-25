import type { Answer, Body, LogLine } from "./index.types.ts";

/** A kept write on disk: what to run again, or how it ended. */
export type SavedWrite = Readonly<{
  signature: string;
  path: string;
  /** Empty once the write has ended. */
  body: Body;
  startedAt: number;
  acceptedAt: number;
  finishedAt?: number;
  answer?: Answer;
}>;

/** The file `accepted-writes.json`: the kept writes, as saved. */
export type WritesFile = Readonly<{ writes: readonly SavedWrite[] }>;

/** What the file's failure to be read is reported with: the error and the board's log. */
export type UnreadableFailure = Readonly<{ err: unknown; log: LogLine }>;
