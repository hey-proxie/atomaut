/** Types of code-host-ci-runs. */

/**
 * The workflow runs and jobs a code host reports for a pull request or a branch, as the board reads them.
 */

/**
 * A workflow run as the code host says it is (contract 1.17). `status` is where it is, and `conclusion` is how it ended, which is null until it has; GitHub's own words are kept (`success`, `failure`, `cancelled`, `skipped`, `neutral`, ...), because what
 * counts as a pass is the caller's. `url` is the run's page and `name` the workflow's. `jobs` counts the jobs that have completed of all the run lists, or is null when the run lists none yet.
 */
export type CiRun = Readonly<{
  status: "queued" | "in_progress" | "completed"; conclusion: string | null; url: string; name: string; jobs: Readonly<{ done: number; total: number }> | null;
  /** The latest attempt's number and when it started (ISO time, absent when the host does not say), and each job of it (contract 4.14). */
  attempt?: number;
  startedAt?: string; jobList?: readonly CiJob[];
  /** The commit the run is of (contract 5.5, HEY-394), absent when the host does not say. A host that says it also says `CiJob.notAcquired`. */
  headSha?: string;
}>;

/** One job of a run's latest attempt (contract 4.14). `waiting` is a job held by something other than a want of a runner (an approval, a concurrency group). `queuedAt` (ISO time, null when the host does not say) is read only while the job is `queued`. `completedAt` (ISO time, absent until it has) and `failedSteps`, the names of the steps that failed, are contract 5.2 (HEY-369), and absent when the host does not say. */
export type CiJob = Readonly<{ name: string; status: "queued" | "in_progress" | "completed" | "waiting"; conclusion: string | null; queuedAt: string | null; completedAt?: string; failedSteps?: readonly string[];
  /** Contract 5.5 (HEY-394): whether no runner ever took the job, so it ended with no step run. Absent for a job that did not end `cancelled` or `failure`, and when the host cannot say; absent is never false. */
  notAcquired?: boolean;
  /** When the job was created (ISO time) and the labels it asked a runner to have (contract 5.5). Said for the jobs of a run that holds an unacquired one. */
  createdAt?: string; labels?: readonly string[];
  /** The address of the job's page (contract 5.5), as `FailingCheck.detailsUrl` gives one: what `rerunFailedChecks` takes. */
  detailsUrl?: string }>;

/** One artifact a run uploaded, of any attempt (contract 4.14): when it was created (ISO time) and whether it has expired. */
export type RunArtifact = Readonly<{ createdAt: string; expired: boolean }>;

/**
 * One workflow run on a branch, with its jobs' billable facts (contract 1.22): `headSha` is the commit it ran on and `createdAt` when the host created it (ISO time). Each job carries the labels of the runner it ran on and when it started
 * and completed (ISO times, null until it has), which is all a caller needs to bill it. A run read as settled comes back with `jobs: []`. `attempt` (contract 4.13) is the run's attempt number, 1 for a run never re-run; the jobs of a run answered with it are those of every attempt up to it. A host that does not report it is read as attempt 1.
 */
export type BranchCiRun = Readonly<{
  id: number; headSha: string; createdAt: string; status: "queued" | "in_progress" | "completed"; attempt?: number;
  jobs: readonly Readonly<{ labels: readonly string[]; startedAt: string | null; completedAt: string | null }>[];
}>;

/**
 * One workflow run of a repository as the board reads it for a trigger that never starts (contract 4.7): `workflow` is its workflow's path (`.github/workflows/ci.yml`) and `name` its name, `runId` and `url` the run and its page, `event`
 * what started it (`pull_request_target`), `conclusion` how it ended (`startup_failure`), or null while it has not, and `createdAt` when the host created it (ms). `attempt` (contract 5.15, HEY-556, OPTIONAL) is the number of the attempt listed: a rerun keeps the run's id and takes the next one.
 */
export type WorkflowRunBrief = Readonly<{ workflow: string; name: string; runId: number; url: string; event: string; conclusion: string | null; createdAt: number; attempt?: number }>;
