/**
 * The record's shape is a contract with `run-job.yml`, which lives in `a11ign/control` and cannot be imported: nothing in this repository
 * checks these field names against the playbook's.
 */
export type LabJobRecord = { schema: number, job: string, row: number, invocation: string, outcome: string, exit: number,
              commit?: string, host?: string, finishedAt: string };

/** The seams of `readLabJobRecords`: the directories to read, the directory lister, the file reader, and the told-of-skips hook. */
export type LabJobReadSeams = { dirs?: string[]; list?: typeof import("node:fs").readdirSync; read?: typeof import("node:fs").readFileSync; skipped?: (file: string) => void; };

/** The directory a `readRecordsIn` call reads, with the lister, the reader and the skip hook it reads with. */
export type RecordDirectoryRead = { dir: string; list: typeof import("node:fs").readdirSync; read: typeof import("node:fs").readFileSync; skipped: (file: string) => void; };

/** The error code of a failed file-system call, when it has one. */
export type ErrnoLike = { code?: unknown };

/** The order `labJobFinishedOrders` files for one row whose lab jobs have ended. */
export type LabJobFinishedOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The row an ended lab job is for, its holder's session, and the records of the jobs that ended. */
export type FinishedOrderInput = { row: any; session: string; ended: LabJobRecord[]; };

/** The seam of `readDispatchedLabJobs`: how the process listing is made. */
export type DispatchedJobsSeams = { run?: () => string; };
