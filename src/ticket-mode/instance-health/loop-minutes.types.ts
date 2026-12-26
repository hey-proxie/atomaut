import type { BoardPort } from "../request-thread.types.ts";
import type { ToRequests } from "../thread-messages.types.ts";
import type { LoopMinute, ReadDurations } from "./loop-minute.types.ts";

export type LoopRecorder = Readonly<{
  /** A page read of `route` that took `ms`, of which the board itself spent `ownMs` (all of it unless said), the rest a wait on the tracker, counted in the minute under way. */
  read: (route: string, ms: number, ownMs?: number) => void;
  /** A read of `route` the board thread answered, which took `ms`, counted in the minute under way. */
  forwarded: (route: string, ms: number) => void;
  /** Ends the minute under way with the loop's reading of it, and writes it. Never rejects. */
  minute: (reading: Readonly<{ at: number; p99Ms: number }>) => Promise<void>;
}>;

export type LoopRecorderDependencies = Readonly<{
  path: string;
  /** How many runs are live now. */
  live: () => number;
  /** The board thread's p99 over its last hour, or null when none has been heard. */
  boardHourP99Ms?: () => number | null;
  err?: (line: string) => void;
}>;

/** A sink for one line of text, such as the error output. */
export type LineSink = (line: string) => void;

/** A sink for the cause of a failure. */
export type CauseSink = (cause: unknown) => void;

/** What a run of failures keeps: it says the first failure once, and is over when a write succeeds again. */
export type FailureSays = Readonly<{ failed: CauseSink; over: () => void }>;

/** Appends one minute to the file the loop minutes are kept in. */
export type MinuteAppend = (minute: LoopMinute) => Promise<void>;

/** The reads counted since the last take, and how the take is answered. */
export type ReadTally = Readonly<{ add: LoopRecorder["forwarded"]; take: () => ReadDurations }>;

/** The reads this thread answered: each whole duration, the board's own time of it, and each wait on the tracker. */
export type SplitReads = Readonly<{ reads: ReadDurations; own: ReadDurations; trackerWaits: ReadDurations }>;

/** The reads a loop minute splits into the whole duration, the board's own time of it and the tracker waits. */
export type SplitTally = Readonly<{ add: LoopRecorder["read"]; take: () => SplitReads }>;

/** The appender and the failure record a minute is written with. */
export type Writer = Readonly<{ append: MinuteAppend; failures: FailureSays }>;

/** The address a listening test server reports: its port. */
export type ListeningAddress = { port: number };

/** The stand-in board thread: its port, and a promise that resolves when the request thread listens. */
export type StandInBoard = { port: BoardPort; listening: Promise<void> };

/** A listener of the stand-in board thread's messages. */
export type MessageListener = (message: ToRequests) => void;
