/** What finishing a crashed run is given: the error it crashed on and the time. */
export type FinishCrashedGiven = { err: unknown; now: number };

/** What retrying a closed run is given: the error it crashed on and the time. */
export type RetryClosedGiven = { error: unknown; at: number };

/** A failing call that gives an error, as the tests make it. */
export type ErrorSource = () => Error;

/** A call that fails with whatever it throws, as the tests make it. */
export type FailureSource = () => unknown;
