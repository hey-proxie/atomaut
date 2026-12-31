/**
 * A source the project does not have (HEY-340): each of these runs a read and says {@link NotApplicableError} where the failure is that there is nothing to read.
 * @module
 */
import { refusalStatus } from "../../lib/text/gh-status.ts";
import type { ProjectFileRead, WorkflowLocation, WorkflowRunsRead } from "./absent.types.ts";
import type { Repository } from "./readers/repository.types.ts";
import { NotApplicableError } from "./stall.ts";

/**
 * What `read` makes of the fleet file at `path`. A MISSING file is a project with no fleet; one that is there but stale, malformed or unreadable stays a
 * failure to ask, so a watcher that stopped is still caught.
 * @param path the file `read` reads
 * @param read the reader of the file
 */
export function ifTheProjectHasIt<T>(path: string, read: ProjectFileRead<T>): T {
  try {
    return read();
  } catch (error) {
    throw absentFile(error, path);
  }
}

function absentFile(error: unknown, path: string): unknown {
  const { code, path: missing } = error as NodeJS.ErrnoException;
  return code === "ENOENT" && missing === path ? new NotApplicableError(`${path} does not exist, so there is nothing to read`) : error;
}

/**
 * What `read` answers about one workflow. GitHub answers 404 for a repository the account cannot see as it does for a workflow that is not there, so a 404 is
 * "no such workflow" only when the repository's runs can be read.
 * @param of the repository and the workflow asked about
 * @param of.github the GitHub reads
 * @param of.repo the repository
 * @param of.workflow the workflow's file name
 * @param read the read of the workflow's runs
 */
export async function ifTheRepositoryHasIt<T>({ github, repo, workflow }: WorkflowLocation, read: WorkflowRunsRead<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const isAbsent = refusalStatus(error) === 404 && await canReadRuns({ github, repo });
    throw isAbsent ? new NotApplicableError(`${repo} has no workflow ${workflow}`) : error;
  }
}

/** Whether the runs of `repo` can be read at all, asked of `github`. */
async function canReadRuns({ github, repo }: Repository): Promise<boolean> {
  try {
    await github.api(`repos/${repo}/actions/runs?per_page=1`);
    return true;
  } catch {
    return false;
  }
}
