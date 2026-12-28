/** How a run stands: the try the time belongs to, and `at`, when the next one is (`waiting`), when it was asked (`running`), or when the last job ended (`spent`). */
export type WaitView = Readonly<{ state: "waiting" | "running" | "spent"; try: number; at: number }>;

/** A number of reruns for each job, by the job's name. */
export type JobCounts = Readonly<Record<string, number>>;

/**
 * One run: its pull request (null for a scheduled run), workflow and commit, the names of the unacquired jobs (`jobs`) and of those no worker is told of (`hidden`), whether they asked for a Mac, the reruns made for each job (`jobTries`, which a release before HEY-556 did not write) and the highest of them among the unacquired ones (`tries`),
 * the attempt the last was asked at, when, and whether the host `answered`, its last refusal, and how it stood at the last look.
 */
export type UnacquiredRecord = Readonly<{
  repository: string; runId: number; pull: string | null; workflow: string; head: string; jobs: readonly string[]; hidden: readonly string[]; mac: boolean;
  tries: number; jobTries?: JobCounts; attempt?: number; askedAt?: number; answered?: boolean; refused?: Readonly<{ why: string; at: number }>; view: WaitView | null;
}>;

/** The records of the board's runs, by `owner/repo#runId`. */
export type UnacquiredRecords = Readonly<Record<string, UnacquiredRecord>>;
