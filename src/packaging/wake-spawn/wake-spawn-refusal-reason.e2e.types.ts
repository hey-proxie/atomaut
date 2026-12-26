/** The error `execFileSync` throws when a child exits non-zero: the usual error, with the child's stderr on it. */
export type FailedExecution = Error & { stderr: string };
