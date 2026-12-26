/** A job's repository and job id, as its details link names them. */
export type JobAddress = { repo: string; jobId: number };

/** A job's details: its repository, its run and its job id. */
export type JobDetails = { repo: string; runId: number; jobId: number };

/** A run's repository and run id. */
export type RunRef = { repo: string; runId: number };

/** Writes one line of the log of a check. */
export type LineLogger = (line: string) => void;

/** Takes the error a refused read threw, and reports it. */
export type RefusalHandler = (error: unknown) => void;

/** A command a test recorded: its program, its arguments and its environment. */
export type RecordedCommand = { file: string; args: readonly string[]; env: unknown };

/** A run as the list of the repository's runs answers it. */
export type ListedRun = { id: number; workflow_id: number; status: string };

/** Who is told of a log that could not be read: `log`, or `onNoAnswer` for a read GitHub gave no answer to. */
export type CheckLogSinks = Readonly<{ log: LineLogger; onNoAnswer?: ((why: string) => void) | undefined }>;
