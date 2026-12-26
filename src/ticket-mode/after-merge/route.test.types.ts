// @ts-check

/** The error a route answers with, as the test reads it. */
export type ErrorBody = { error: string };

/** The follow-up request a failed check's answer carries, as the test reads it. */
export type FollowUpAnswer = { followUpText: string };
