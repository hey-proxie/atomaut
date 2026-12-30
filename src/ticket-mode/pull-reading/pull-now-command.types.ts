// @ts-check
/**
 * What `ticket:pull-now` prints for a pull request the code host read. The stop hook (`standoffStop` in `hook.ts`) reads the head and description now, because a stand-off round may end `reviewed` only when it changed something.
 */
export type PullNow = Readonly<{ head: string; body: string }>;

/** What the code host read of a pull request: its head, or null when it has none, and its description when it has one. */
export type PullFeedback = Readonly<{ head: string | null; body?: string }>;

/** The answer of `pullNowOf`: a success with the printed JSON, or a failure with its message and exit code. */
export type PullNowAnswer = { code: 0; out: string } | { code: 1 | 2; out: string };
