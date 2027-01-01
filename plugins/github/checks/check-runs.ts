import type { AsyncGh, Gh } from "../index.types.ts";
import type { CheckLogSinks, JobAddress, JobDetails, LineLogger, RefusalHandler, RunRef } from "./check-runs.types.ts";

/**
 * An error's whole message on one line: the command on its first line and GitHub's reason after it.
 * @param error the error a refused call threw, or any other value
 */
const wholeMessage = (error: unknown): string => String((error as Error)?.message ?? error).split("\n").map((line) => line.trim()).filter((line) => line !== "").join(" ");

/**
 * The `gh` arguments that read the log of `job`. `gh api` exits 1 on a terminal escape sequence unless told to allow it, so the log is read with its colour codes and the caller strips them.
 * @param job the job whose log is read: its repository and job id
 * @param job.repo the repository, as owner/name
 * @param job.jobId the job's id in that repository
 */
const logArguments = (job: JobAddress): string[] => ["api", `repos/${job.repo}/actions/jobs/${job.jobId}/logs`, "--allow-escape-sequences"];

/** Whether `error` is GitHub refusing the read, which no later read changes: an HTTP 4xx other than 429. PURE. */
const isRefusal = (error: unknown): boolean => /HTTP 4(?!29)\d\d/.test(wholeMessage(error));

/** Whether `error` is the outside client's breaker holding the read off, which the outage's own lines cover (HEY-503). Told by its name, as a plugin imports only types from core. PURE. */
const isHeldOff = (error: unknown): boolean => (error as Error)?.name === "ServiceUnavailableError";

/** Whether `error` left the read with no answer: one held off is, though its words quote the status of the call that was refused. PURE. */
const isUnanswered = (error: unknown): boolean => isHeldOff(error) || !isRefusal(error);

/**
 * What is logged of a log that could not be read.
 * @param detailsUrl the address the check reports for its job
 * @param error the error the read threw
 */
const unreadable = (detailsUrl: string, error: unknown): string => `the log of the job at ${detailsUrl} could not be read: ${wholeMessage(error)}`;

/**
 * The log of the job `detailsUrl` names, its colour codes included. Null when the address
 * names no job or the log could not be read, and the reason is logged.
 * @param detailsUrl the address the check reports for its job
 * @param gh runs `gh` and answers what it printed
 * @param log receives the reason a log could not be read
 */
export function readCheckLog(detailsUrl: string, gh: Gh, log: LineLogger): string | null {
  const job = jobOfDetails(detailsUrl);
  return job === null ? null : readJobLog(job, gh, (error) => log(unreadable(detailsUrl, error)));
}

/**
 * The log `gh` reads of `job`, or null once `onRefused` has been told why it could not.
 * @param job the job whose log is read
 * @param job.repo the repository, as owner/name
 * @param job.jobId the job's id in that repository
 * @param gh runs `gh` and answers what it printed
 * @param onRefused receives the error of a read that failed
 */
function readJobLog(job: JobAddress, gh: Gh, onRefused: RefusalHandler): string | null {
  try {
    return gh(logArguments(job));
  } catch (error) {
    onRefused(error);
    return null;
  }
}

/**
 * The Actions job a check's details address names: its repository (`owner/name`), workflow run and job. `null` for any other address, a commit status's included.
 * @param detailsUrl the details address a check reports
 */
export function jobOfDetails(detailsUrl: string): JobDetails | null {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(detailsUrl);
  return match === null ? null : { repo: match[1], runId: Number(match[2]), jobId: Number(match[3]) };
}

/**
 * {@link readCheckLog} without holding the process still. A read GitHub gave no answer to is told to `onNoAnswer`, when one is given, and not logged; nor is one the breaker held off.
 * @param detailsUrl the address the check reports for its job
 * @param gh runs `gh` and resolves with what it printed
 * @param sinks who is told of a read that failed
 * @param sinks.log receives the reason a log could not be read
 * @param sinks.onNoAnswer told instead of `log` when GitHub gave no answer
 */
export async function readCheckLogAsync(detailsUrl: string, gh: AsyncGh, { log, onNoAnswer }: CheckLogSinks): Promise<string | null> {
  const job = jobOfDetails(detailsUrl);
  return job === null ? null : readJobLogAsync(job, gh, (error) => {
    if (onNoAnswer !== undefined && isUnanswered(error)) return onNoAnswer(wholeMessage(error));
    if (isHeldOff(error)) return;
    log(unreadable(detailsUrl, error));
  });
}

/**
 * {@link readJobLog} of `job` through `gh`, telling `onRefused`, without holding the process still.
 * @param job the job whose log is read
 * @param job.repo the repository, as owner/name
 * @param job.jobId the job's id in that repository
 * @param gh runs `gh` and resolves with what it printed
 * @param onRefused receives the error of a read that failed
 */
async function readJobLogAsync(job: JobAddress, gh: AsyncGh, onRefused: RefusalHandler): Promise<string | null> {
  try {
    return await gh(logArguments(job));
  } catch (error) {
    onRefused(error);
    return null;
  }
}

/**
 * The first line of a refusal: why GitHub would not rerun.
 * @param error the error the rerun threw
 */
export const refusalLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];

/**
 * The `gh` arguments that read how `run` concluded, fresh: a list served from a cache could still hold the conclusion of the attempt before.
 * @param run the run: its repository and id
 * @param run.repo the repository, as owner/name
 * @param run.runId the id of the run
 */
export const conclusionArguments = ({ repo, runId }: RunRef): string[] => ["api", "-H", "Cache-Control: no-cache", `repos/${repo}/actions/runs/${runId}`, "--jq", ".conclusion"];

/**
 * The `gh` arguments that rerun what failed of `run`. A run that concluded `cancelled` is rerun whole: where it was ended at its first failure (HEY-680) the job that failed reads `cancelled`, so `--failed` can pick up the `gate` alone.
 * @param run the run: its repository and id
 * @param run.repo the repository, as owner/name
 * @param run.runId the id of the run
 * @param conclusion what {@link conclusionArguments} printed
 */
export const rerunArguments = ({ repo, runId }: RunRef, conclusion: string): string[] =>
  ["run", "rerun", String(runId), ...(conclusion.trim() === "cancelled" ? [] : ["--failed"]), "-R", repo];

/**
 * Reruns what failed of the runs `detailsUrls` name ({@link rerunArguments}). Answers why GitHub refused (the first line it gave), or null once they are rerun.
 * @param detailsUrls the details addresses of the checks to rerun
 * @param gh runs `gh` and answers what it printed
 */
export function rerunFailedChecks(detailsUrls: readonly string[], gh: Gh): string | null {
  try {
    for (const run of runsOf(detailsUrls)) rerunWhatFailed(run, gh);
    return null;
  } catch (error) {
    return refusalLine(error);
  }
}

/** Reads how `run` concluded with `gh` and reruns what failed of it. THROWS what `gh` throws. */
function rerunWhatFailed(run: RunRef, gh: Gh): void {
  const conclusion = gh(conclusionArguments(run));
  gh(rerunArguments(run, conclusion));
}

/**
 * The workflow runs `detailsUrls` name, each once, as (repository, run id) pairs: a run's failed jobs are rerun together.
 * @param detailsUrls the details addresses the runs are read from
 */
export function runsOf(detailsUrls: readonly string[]): RunRef[] {
  const seen = new Map<string, RunRef>();
  for (const url of detailsUrls) {
    const job = jobOfDetails(url);
    if (job !== null) seen.set(`${job.repo}#${job.runId}`, { repo: job.repo, runId: job.runId });
  }
  return seen.values().toArray();
}

/**
 * {@link rerunFailedChecks} without holding the process still: the runs are rerun one at a time, in order, and the first refusal stops the rest.
 * @param detailsUrls the details addresses of the checks to rerun
 * @param gh runs `gh` and resolves with what it printed
 */
export async function rerunFailedChecksAsync(detailsUrls: readonly string[], gh: AsyncGh): Promise<string | null> {
  try {
    for (const run of runsOf(detailsUrls)) await rerunWhatFailedAsync(run, gh);
    return null;
  } catch (error) {
    return refusalLine(error);
  }
}

/** {@link rerunWhatFailed} of `run` with `gh`, without holding the process still. */
async function rerunWhatFailedAsync(run: RunRef, gh: AsyncGh): Promise<void> {
  const conclusion = await gh(conclusionArguments(run));
  await gh(rerunArguments(run, conclusion));
}
