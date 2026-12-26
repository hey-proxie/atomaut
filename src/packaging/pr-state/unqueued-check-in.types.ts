/** One pull request as GitHub answers the reader's query, by field name. */
export type PullRecord = Record<string, unknown>;

/** #2777 as it stood at 06:31Z, as recorded: its head commit and the removal from the merge queue whose merge group was built from it. */
export type LaterRecording = { headCommit: PullRecord; removal: PullRecord };

/** The unqueued list `check_in` carries under `unqueued` when `detail` is true: each pull request with its removal. */
export type UnqueuedReading = { unqueued: { pulls: { removal: { failedJobs: string[] } }[] }[] };

/** The answer of an older board, which has no unqueued route, so its `unqueued` is null. */
export type OlderBoardReading = { unqueued: unknown };
