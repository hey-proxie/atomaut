/**
 * The dashboard files a repository is asked for, read through the code host's rows: no core file calls `gh` (ADR 0012).
 * @module
 */
import { rows } from "../../plugins/rows.ts";
import type { DashboardFile } from "../../ticket-mode/settings/monitoring-settings.types.ts";
import { isDashboardFileName } from "./dashboard-rules.ts";
import type { DashboardCode, FetchedFile, FetchedRepository } from "./project-dashboards.types.ts";

const DASHBOARD_PATH = /^grafana\/([^/]+\.json)$/;
const TIMEOUT_MS = 30_000;
/** Far above the size a dashboard is taken at, so that a larger file is refused for its size and not reported as unreadable. */
const MOST_READ_BYTES = 64 * 1024 * 1024;

/** The code host, as the account the process runs under. */
export function liveCode(): DashboardCode {
  return { rows: rows(), run: rows().runnerWith({ timeoutMs: TIMEOUT_MS, maxBuffer: MOST_READ_BYTES, echo: false }) };
}

/**
 * What the `grafana/` folder of `repository` holds. A read that fails is answered as unreadable, never as a folder with less in it.
 * @param repository the repository, as `owner/name`
 * @param code what it is read through
 */
export function repositoryDashboards(repository: string, code: DashboardCode): FetchedRepository {
  try {
    return { files: filesOf(repository, code) };
  } catch (error) {
    return { unreadable: oneLineOf(error) };
  }
}

/** Each dashboard file of `repository`, read through `code`. It throws when the folder cannot be listed. */
function filesOf(repository: string, code: DashboardCode): Map<string, FetchedFile> {
  const paths = code.rows.treeFilesOf({ repo: repository, run: code.run });
  const names = paths.flatMap((path) => DASHBOARD_PATH.exec(path)?.[1] ?? []);
  return new Map(names.map((name) => [name, fileOf(repository, name, code)]));
}

/** The file `name` of `repository`, read through `code`. One whose name is refused is not asked for, since the name would go into the address. */
function fileOf(repository: string, name: string, code: DashboardCode): FetchedFile {
  return isDashboardFileName(name) ? readFile({ repository, path: `grafana/${name}` }, code) : { text: "" };
}

/**
 * The text of the file at `path` of `repository` on `branch`, the default branch when none is named, read through `code`, or why it could not be read.
 * @param file the repository, the path and the branch
 * @param file.repository the repository, as `owner/name`
 * @param file.path the file's path from the root
 * @param file.branch the branch that is read
 * @param code what it is read through
 */
export function readFile({ repository, path, branch }: DashboardFile, code: DashboardCode): FetchedFile {
  try {
    return { text: code.rows.rawFileTextOf({ repo: repository, path, ...(branch === undefined ? {} : { ref: branch }), run: code.run }) };
  } catch (error) {
    return { unreadable: oneLineOf(error) };
  }
}

/** What `error` says, on one line: each line of the update's output is one line of the store. */
function oneLineOf(error: unknown): string {
  return String((error as Error)?.message ?? error).trim().replaceAll(/\s*\n\s*/g, " ");
}
