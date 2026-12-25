import type { AsyncGh, Gh } from "../index.types.ts";

/**
 * An error's whole message on one line: the command on its first line and GitHub's reason after it.
 * @param err the error a refused call threw, or any other value
 */
const wholeMessage = (err: unknown): string => String((err as Error)?.message ?? err).split("\n").map((line) => line.trim()).filter((line) => line !== "").join(" ");

/**
 * The `gh` arguments that read the log of `job`. `gh api` exits 1 on a terminal escape sequence unless told to allow it, so the log is read with its colour codes and the caller strips them.
 * @param job the job whose log is read: its repository and job id
 * @param job.repo the repository, as owner/name
 * @param job.jobId the job's id in that repository
 */
const logArgs = (job: { repo: string; jobId: number }): string[] => ["api", `repos/${job.repo}/actions/jobs/${job.jobId}/logs`, "--allow-escape-sequences"];

/**
 * What is logged of a log that could not be read.
 * @param detailsUrl the address the check reports for its job
 * @param err the error the read threw
 */
const unreadable = (detailsUrl: string, err: unknown): string => `the log of the job at ${detailsUrl} could not be read: ${wholeMessage(err)}`;

/**
 * The log of the job `detailsUrl` names, its colour codes included. Null when the address
 * names no job or the log could not be read, and the reason is logged.
 * @param detailsUrl the address the check reports for its job
 * @param gh runs `gh` and answers what it printed
 * @param log receives the reason a log could not be read
 */
export function readCheckLog(detailsUrl: string, gh: Gh, log: (line: string) => void): string | null {
  const job = jobOfDetails(detailsUrl);
  return job === null ? null : readJobLog(job, gh, (err) => log(unreadable(detailsUrl, err)));
}

/**
 * The log `gh` reads of `job`, or null once `onRefused` has been told why it could not.
 * @param job the job whose log is read
 * @param job.repo the repository, as owner/name
 * @param job.jobId the job's id in that repository
 * @param gh runs `gh` and answers what it printed
 * @param onRefused receives the error of a read that failed
 */
function readJobLog(job: { repo: string; jobId: number }, gh: Gh, onRefused: (err: unknown) => void): string | null {
  try {
    return gh(logArgs(job));
  } catch (err) {
    onRefused(err);
    return null;
  }
}

/**
 * The Actions job a check's details address names: its repository (`owner/name`), workflow run and job. `null` for any other address, a commit status's included.
 * @param detailsUrl the details address a check reports
 */
export function jobOfDetails(detailsUrl: string): { repo: string; runId: number; jobId: number } | null {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(detailsUrl);
  return match === null ? null : { repo: match[1], runId: Number(match[2]), jobId: Number(match[3]) };
}

/**
 * {@link readCheckLog} without holding the process still.
 * @param detailsUrl the address the check reports for its job
 * @param gh runs `gh` and resolves with what it printed
 * @param log receives the reason a log could not be read
 */
export async function readCheckLogAsync(detailsUrl: string, gh: AsyncGh, log: (line: string) => void): Promise<string | null> {
  const job = jobOfDetails(detailsUrl);
  return job === null ? null : readJobLogAsync(job, gh, (err) => log(unreadable(detailsUrl, err)));
}

/**
 * {@link readJobLog} of `job` through `gh`, telling `onRefused`, without holding the process still.
 * @param job the job whose log is read
 * @param job.repo the repository, as owner/name
 * @param job.jobId the job's id in that repository
 * @param gh runs `gh` and resolves with what it printed
 * @param onRefused receives the error of a read that failed
 */
async function readJobLogAsync(job: { repo: string; jobId: number }, gh: AsyncGh, onRefused: (err: unknown) => void): Promise<string | null> {
  try {
    return await gh(logArgs(job));
  } catch (err) {
    onRefused(err);
    return null;
  }
}

/**
 * The first line of a refusal: why GitHub would not rerun.
 * @param err the error the rerun threw
 */
export const refusalLine = (err: unknown): string => String((err as Error)?.message ?? err).split("\n")[0];

/**
 * Reruns the failed jobs of the runs `detailsUrls` name. Answers why GitHub refused (the first line it gave), or null once they are rerun.
 * @param detailsUrls the details addresses of the checks to rerun
 * @param gh runs `gh` and answers what it printed
 */
export function rerunFailedChecks(detailsUrls: readonly string[], gh: Gh): string | null {
  try {
    for (const { repo, runId } of runsOf(detailsUrls)) gh(["run", "rerun", String(runId), "--failed", "-R", repo]);
    return null;
  } catch (err) {
    return refusalLine(err);
  }
}

/**
 * The workflow runs `detailsUrls` name, each once, as (repository, run id) pairs: a run's failed jobs are rerun together.
 * @param detailsUrls the details addresses the runs are read from
 */
export function runsOf(detailsUrls: readonly string[]): { repo: string; runId: number }[] {
  const seen = new Map<string, { repo: string; runId: number }>();
  for (const url of detailsUrls) {
    const job = jobOfDetails(url);
    if (job !== null) seen.set(`${job.repo}#${job.runId}`, { repo: job.repo, runId: job.runId });
  }
  return [...seen.values()];
}

/**
 * {@link rerunFailedChecks} without holding the process still: the runs are rerun one at a time, in order, and the first refusal stops the rest.
 * @param detailsUrls the details addresses of the checks to rerun
 * @param gh runs `gh` and resolves with what it printed
 */
export async function rerunFailedChecksAsync(detailsUrls: readonly string[], gh: AsyncGh): Promise<string | null> {
  try {
    for (const { repo, runId } of runsOf(detailsUrls)) await gh(["run", "rerun", String(runId), "--failed", "-R", repo]);
    return null;
  } catch (err) {
    return refusalLine(err);
  }
}
