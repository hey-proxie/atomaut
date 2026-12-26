/** A run to cancel: its repository, as `owner/name`, and its id. */
export type CancelledRun = Readonly<{ repo: string; runId: number }>;
