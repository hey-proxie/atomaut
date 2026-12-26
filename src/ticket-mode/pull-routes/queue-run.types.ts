import type { CheckFailure } from "../check-failures/read-failures.types.ts";

/** The merge queue's run behind a removal: its address, the names of the jobs that failed, the head it built (null when the host cannot say), and with `failures` why each job failed. */
export type QueueRun = Readonly<{ runUrl: string; jobs: readonly string[]; builtHead: string | null; failures?: readonly CheckFailure[] }>;

/** The `queueRun` field of a record's answer: the run of a removal, or null when that run could not be read. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the record answer leaves queueRun out when the request does not ask for it (pull-route.ts spreads it only when asked; pull-route.test.ts:273 checks the key is absent), and queueRunAsked (queue-run.ts:17) gives null when the run cannot be read, which the served JSON keeps
export type QueueRunAnswer = Readonly<{ queueRun?: QueueRun | null }>;

/** What a run is looked up by: the merge group's commit the removal was made at, and the request's `failures`, when asked. */
export type QueueRunAsk = Readonly<{ groupCommit: string | null; asked: string | null }>;
