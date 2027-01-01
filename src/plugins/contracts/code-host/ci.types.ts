/** Code host contract: checks and workflow runs. */

import type { BranchCiRun, CiRun, RunArtifact, WorkflowRunBrief } from "../code-host-ci-runs.types.ts";
import type { CheckProgress } from "../code-host-pull-feedback.types.ts";
import type { QueueFailureJob } from "./merge-queue.types.ts";

/**
 * The checks failing on the head of a repository's default branch (contract 1.13): the branch, its head commit, and the names of the checks failing there, check runs and commit statuses both,
 * the newest of each name as the red-check decider reads it. `passing` (contract 1.15) is the positive side: the names whose newest run concluded green there, and `pending` the names whose newest run has not
 * concluded (running, queued, cancelled or stale). A check that is pending, missing or not read is in neither of `failing` and `passing`, so "not failing" is not "passing"; a name in none of the three is a check the head reports no run of.
 * Both are absent for a host of 1.14, which is read as one that names none.
 */
export type DefaultBranchRed = Readonly<{ branch: string; head: string; failing: readonly string[]; passing?: readonly string[]; pending?: readonly string[] }>;

/**
 * How one workflow stands on a repository's default branch (contract 4.16), by the newest run that says: a failure or a timeout of a run no pull request started, or a success of a push or a manual dispatch. A cancelled, skipped, neutral or
 * unfinished run says nothing, and a `startup_failure` is `recentWorkflowRuns`' to report. `none` is a repository with no such workflow, or no run that says. `failed` names the newest failed run and its failed `jobs`, `since` (ms) when the first
 * failed run after the last green one was created, and `streak` how many failed runs there are from it; with no green run among those read, both count from the oldest failure read.
 * A run being re-run has no conclusion, so while a re-run newer than the run that says has not concluded, and that run did not fail, the host cannot say: null.
 */
export type WorkflowStanding =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "green"; runId: number }>
  | Readonly<{ kind: "failed"; runId: number; runUrl: string; since: number; streak: number; jobs: readonly QueueFailureJob[] }>;

/** How a job's log is read (contract 5.10): a read the host got no answer to (any failure but an HTTP 4xx other than 429) is told to `onNoAnswer` and not logged, for a caller that asks again. Every other failure is logged. */
export type CheckLogOptions = Readonly<{ onNoAnswer?: (why: string) => void }>;

/**
 * The line for an organisation's CI jobs, as read at one moment (contract 5.19): how many jobs run, since when (ms) each waiting job has waited for a runner, and the open pull requests of each of its repositories, by lower-cased
 * `owner/name`: how many there are, and the addresses of those listed (a repository with very many lists only some).
 */
export type JobLine = Readonly<{ running: number; waitingSince: readonly number[]; openPulls: Readonly<Record<string, OpenPulls>> }>;

/** The open pull requests of one repository: how many there are, and the addresses of those listed. */
export type OpenPulls = Readonly<{ count: number; urls: readonly string[] }>;

/** A code host's checks and workflow runs: what failed or is running, their logs and artifacts, and rerunning and cancelling them. */
export interface CodeHostCi {
  /**
   * The line for the CI jobs of `organisation`, the owner of a repository (contract 5.19), over every repository of it that is not archived, or null for "could not ask": an owner the host cannot read, any call that fails and any list it
   * could not read whole are all null. Null is never an empty line. A host without it is read as one that cannot be asked, and the board then holds no start for the line or for open pull requests.
   */
  readJobLine?(organisation: string): Promise<JobLine | null>;
  /**
   * The checks failing on the head of `repository`'s default branch (contract 1.13), or null for "could not ask": a repository the host cannot read, a branch with no head, and an answer of another shape are all
   * null. Null is never "nothing is red". A host without it is read as one that names none, and no red check is called main's.
   */
  readDefaultBranchRed?(repository: string): Promise<DefaultBranchRed | null>;
  /**
   * The workflow run `runId` of `repository` (`owner/name`), or null for "could not ask": a run the host does not have, a refused read and an answer it cannot read are all null. Null is never "it has not finished". A host without it is read as one that cannot be asked
   * about a run (contract 1.17).
   */
  readCiRun?(repository: string, runId: number): Promise<CiRun | null>;
  /**
   * Every artifact named exactly `name` of run `runId` of `repository`, those of older attempts included, or null for "could not ask" (contract 4.14). An empty list is a run with no artifact of that name. A host without it is read as one that cannot be asked.
   */
  readRunArtifacts?(repository: string, runId: number, name: string): Promise<readonly RunArtifact[] | null>;
  /**
   * The workflow runs of `repository` (`owner/name`) on `branch`, newest first, each with its jobs (contract 1.22), or null for "could not ask": a repository the host cannot read, an answer it cannot read and a list cut short at the host's page limit are all
   * null. Null is never "no runs". `settled` maps a run id to the attempt whose jobs the caller holds (contract 4.13; a set of ids before). A run whose id is in `settled` and whose attempt (1 when it reports none) is not newer than the held one is answered with no jobs, so the host reads each completed run's jobs once; a run listed with a newer attempt is answered with its jobs. A host without it is read as one that cannot be asked.
   */
  readBranchCi?(repository: string, branch: string, settled: ReadonlyMap<number, number>): Promise<readonly BranchCiRun[] | null>;
  /**
   * The newest `limit` workflow runs of `repository` (`owner/name`), of every workflow and branch, newest first (contract 4.7), or null for "could not ask": a repository the host cannot read and an answer it cannot read are both null, never
   * "no runs". With `event` (contract 4.19, HEY-342), only the runs that event started. The board reads them to report a workflow whose trigger never starts, or a scheduled one that failed. A host without it is read as one that cannot be asked, and the board then reports none.
   */
  recentWorkflowRuns?(repository: string, limit: number, event?: string): Promise<readonly WorkflowRunBrief[] | null>;
  /**
   * How the workflow in file `workflow` (a name such as `release.yml`) of `repository` (`owner/name`) stands on its default branch (contract 4.16), or null for "could not ask": a repository the host cannot read, a refused read and an
   * answer it cannot read are all null, never `none`. Null too while an unsettled re-run leaves it untold ({@link WorkflowStanding}). A host without it is asked nothing, and the board then lists no failed release.
   */
  readWorkflowStanding?(repository: string, workflow: string): Promise<WorkflowStanding | null>;
  /**
   * Contract 4.8 (A11-548). The text of `fileName` in the newest unexpired workflow artifact named `artifactName` of `repository` (`owner/name`), with the time the host created that artifact (an ISO time), or null. Null is "nothing to read": the repository has no
   * unexpired artifact of that name, the artifact has no such file, or the host could not be asked or answered something unreadable. The artifact's run must be on the repository's default branch, never a pull request's or a fork's. The board reads a project's `board-reading` artifact with it. A host without it is read as one that cannot be asked.
   */
  readArtifactFile?(repository: string, artifactName: string, fileName: string): Promise<Readonly<{ text: string; createdAt: string }> | null>;
  /**
   * Contract 5.3 (HEY-388). What {@link readArtifactFile} answers of the newest artifact, of every recent one: the text of `fileName` in each of the newest unexpired workflow artifacts named `artifactName` of `repository`, up to a
   * limit of the host's own, newest first, with the time each was created. An empty list is "nothing to read"; null is "could not ask". An artifact that cannot be downloaded, or has no such file, is left out and does not lose the
   * others. The same runs are trusted. The board reads with it where the host has it, so a reading replaced before the next read is still seen; else with `readArtifactFile`.
   */
  readArtifactFiles?(repository: string, artifactName: string, fileName: string): Promise<ReadonlyArray<Readonly<{ text: string; createdAt: string }>> | null>;
  /**
   * The log of the job behind a failing check, given the address its run reports (`FailingCheck.detailsUrl`), as text, or null for "could not ask": an address that names no job (a commit status
   * reports none) and a log the host would not give are both null. Null is never "the log is empty" (contract 1.5). `options` is for a caller that asks again ({@link CheckLogOptions}).
   * @param detailsUrl the address the failing check's run reports
   */
  readCheckLog(detailsUrl: string, options?: CheckLogOptions): Promise<string | null>;
  /**
   * Reruns the failed jobs of the runs the addresses name (`FailingCheck.detailsUrl`), each run once however many of its jobs are named, and answers why the host refused (its own first line), or null
   * once they are rerun. An address that names no run is left out (contract 1.5). A run that concluded `cancelled` is rerun whole (HEY-680): in a run ended at its first failure the job that failed is cancelled, not failed.
   * @param detailsUrls the addresses of the failing checks whose runs are rerun
   */
  rerunFailedChecks(detailsUrls: readonly string[]): Promise<string | null>;
  /**
   * Reruns the WHOLE runs the addresses name (`FailingCheck.detailsUrl`), each run once however many of its jobs are named, and answers why the host refused (its own first line), or null once they are rerun. An address that names no run is left out (contract 1.28).
   * A host without it is read as one that cannot, and the board then reruns nothing for a pull request blocked behind a cancelled run.
   * @param detailsUrls the addresses of the checks whose whole runs are rerun
   */
  rerunRuns?(detailsUrls: readonly string[]): Promise<string | null>;
  /**
   * Whether any run of the workflows the addresses name (`FailingCheck.detailsUrl`) has not completed at `head` (contract 4.1): queued, waiting or in progress, a run with no job yet included, which the check rollup cannot show. A rerun joins the workflow's concurrency group
   * and cancels a sibling run that is still running, so the board reruns only when this answers false. Null when it could not be read, or when an address names no run the host can find at the head: the board then waits for its next watch. Only runs of the same workflow
   * count; a run of another workflow at the head holds nothing. A host without it is read as one that cannot tell.
   * @param detailsUrls the addresses of the checks whose workflows are asked about
   * @param head the head commit the runs are looked for at
   */
  runsInProgress?(detailsUrls: readonly string[], head: string): Promise<boolean | null>;
  /**
   * How long the check at `detailsUrl` has taken (contract 4.17): the durations, in milliseconds, of the job of the same name in successful runs of the same workflow, or null for "could not ask". Fewer, or none, when the job has seldom run: that is an answer, never null.
   * From contract 5.15 they are those of the longest of the newest 100 successful runs, in no promised order. It may take a call for each run read, so the board asks only about a check that is late already, and keeps the answer. A host without it cannot tell.
   */
  readUsualDurations?(detailsUrl: string): Promise<readonly number[] | null>;
  /** How far the running check at `detailsUrl` has got (contract 5.15), or null for "could not ask" (no job named, a refused read): never "no step has finished", which is `finishedAt: null`. The board stops a check over its time that it cannot ask about. */
  readCheckProgress?(detailsUrl: string): Promise<CheckProgress | null>;
  /**
   * Cancels the runs the addresses in `detailsUrls` name (`FailingCheck.detailsUrl`), each run once however many of its jobs are named, and answers why the host refused one (its own first line, after it tried them all), or null once it took them all: the runs may still be going for a while after. An address that names no
   * run is left out (contract 4.17). A host without it is read as one that cannot, and the board then stops nothing.
   */
  cancelRuns?(detailsUrls: readonly string[]): Promise<string | null>;
}
