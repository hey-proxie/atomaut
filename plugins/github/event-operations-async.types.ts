import type { AsyncGh, Gh } from "./index.types.ts";

/** What a canned `gh` answer says: its text, or a failure with its message. */
export type Say = string | FailedSay;

/** A canned `gh` that answers each call from its arguments. */
export type Script = (arguments_: readonly string[]) => Say;

/** What running an operation gave: the calls it made, its value and what it threw. */
export type Run = Readonly<{ calls: readonly string[]; value?: unknown; threw?: string }>;

/** The synchronous and the asynchronous form of one operation, and how many calls each must make at least. */
export type SameOverForms = { sync: (gh: Gh) => unknown; asynchronous: (gh: AsyncGh) => Promise<unknown>; atLeast?: number };

/** A failure a canned `gh` answers with, carrying its message. */
export type FailedSay = Readonly<{ fail: string }>;

/** An operation given the asynchronous `gh`, answering a value. */
export type AsyncOperation = (gh: AsyncGh) => Promise<unknown>;

/** An operation given the synchronous `gh`, answering a value. */
export type SyncOperation = (gh: Gh) => unknown;

/** The jobs of a run, by name. */
export type JobNames = { jobs: { name: string }[] };

/** The failing checks of a read. */
export type FailingReport = { failing: string[] };

/** The repositories a list names. */
export type RepositoryNames = { repository: string }[];

/** The files a read names. */
export type FileList = { files: string[] };

/** A refusal with its settled state, as a merge answers. */
export type SettledRefusal = { settled: unknown; refusal: unknown };

/** The settled state of a merge or a queue. */
export type SettledOnly = { settled: unknown };

/** The jobs of a run, as counts. */
export type JobCounts = { jobs: unknown };

/** The status of a waiting run. */
export type StatusOnly = { status: string };
