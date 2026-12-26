import type { Result } from "../readings/survey.types.ts";

/** What the fake code host recorded for a test: each request it was asked for, and each argument list it ran. */
export type RecordingHost = { asked: unknown[]; ran: string[][] };

/** What the batch test checks: the results, the calls the code host ran, and the directory the survey was aimed at. */
export type BatchAnswers = { results: Result[]; ran: string[][]; asked: unknown[]; root: string };

/** Runs one survey batch against the substituted code host, and returns its results. */
export type BatchRunner = () => Result[];

/** A task whose outcome is a failure: its task, and the first line of why it failed. */
export type FailedResult = Extract<Result, { ok: false }>;

/** A spawn that failed with an exit status, as a `status` on its error. */
export type ExitedError = Error & { status: number };
