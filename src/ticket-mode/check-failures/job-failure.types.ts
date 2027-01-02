/** Why a job failed, as its log says: the first test it names as failed, or the error the job ended on when it names none. */
export type JobFailure = Readonly<{ kind: "test" | "error"; text: string }>;

/** A test a log line names as failed; `isReport` says the line heads a block of a full report, and `file` is the test's file when the line gives it (unittest, pytest). */
export type NamedTest = Readonly<{ name: string; isReport: boolean; file?: string }>;
