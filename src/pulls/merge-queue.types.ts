import type { QueuePull } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

/** Appends one line of data to the log file at a path. */
export type LogAppend = (path: string, data: string) => void;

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

/** One check on a pull request's head, as its rollup lists it. */
export type RollupCheck = { conclusion?: string; name?: string; };

/** The number and head branch of a pull request that is about to merge. */
export type PullToMerge = { number: number; headRefName: string; };

/** The comparison of a branch with `main` as GitHub answers it: how far the branch is ahead, and its commits. */
export type CompareResult = { ahead_by?: number; commits?: { sha: string; commit?: { message?: string; }; }[]; };

/** The commits a branch holds beyond `main` after its pull request merged: their count, and each one's sha and first message line. */
export type OrphanedCommits = { count: number; commits: { sha: string; message: string; }[]; };

/** A read that returns its value, or throws. */
export type LookupRead<T> = () => T;
