import type { CheckFailure } from "../check-failures/read-failures.types.ts";

/** The merge queue's run behind a removal: its address, the names of the jobs that failed, the head it built (null when the host cannot say), and with `failures` why each job failed. */
export type QueueRun = Readonly<{ runUrl: string; jobs: readonly string[]; builtHead: string | null; failures?: readonly CheckFailure[] }>;

/** What a record's answer adds for the queue: nothing when not asked or with no removal to explain, else the run of the removal, or null when that run could not be read. */
export type QueueRunAnswer = Readonly<Record<string, never>> | Readonly<{ queueRun: QueueRun | null }>;

/** What a run is looked up by: the merge group's commit the removal was made at, and the request's `failures`, when asked. */
export type QueueRunAsk = Readonly<{ groupCommit: string | null; asked: string | null }>;
