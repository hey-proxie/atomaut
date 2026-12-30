import type { QueuePull } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { LogAppend } from "./merge-queue/orphaned-branch.types.ts";

/** What `runMergeQueue` does its I/O through: the log appender, the log's path, and the output and error lines. */
export type QueueIo = { append: LogAppend, logPath: () => string, out: (text: string) => void, err: (text: string) => void };

/** The command line and the seams a test replaces, for `runMergeQueue`. */
export type RunMergeQueueInput = { argv: string[]; } & Partial<QueueIo>;

/** The open pull requests the queue read from the code host. */
export type QueueRead = Readonly<{ prs: QueuePull[] }>;

/** What the queue's answer works from: the open pull requests, the wanted number, and the I/O. */
export type QueueAnswerInput = Readonly<{ prs: QueuePull[]; wanted: string | null; io: QueueIo }>;

/** What a merge of the wanted pull request works from. */
export type MergeWantedInput = Readonly<{ prs: QueuePull[]; wanted: string; io: QueueIo }>;

/** A read that returns its value, or throws. */
export type LookupRead<T> = () => T;
