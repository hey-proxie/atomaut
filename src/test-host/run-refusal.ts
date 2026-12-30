/**
 * library: the mark a guard of the runner leaves when it refuses a whole run, which `scripts/check-changed/test-reuse.ts` reads so that the run records no pass (HEY-461).
 *
 * A guard throws from a globalSetup teardown: rstest fails the run, but its JSON report still says the refused file passed and does not hold the error. When another file failed too, the report alone cannot
 * tell the two apart, and the refused file would be skipped by the next `check:changed`.
 *
 * The mark lies beside the run's report, so it exists only when the caller asked for one. It names the directory of each run that was refused: a run started by a test inherits the report's path, and its
 * refusal is not the outer run's.
 */
import { appendFileSync, readFileSync, realpathSync } from "node:fs";

/** The environment variable the toolchain's rstest config reads for a second JSON report of the run, at a path the caller names. */
export const SUMMARY_REPORT_ENV = "A11Y_RSTEST_SUMMARY_FILE";

/** Where the mark of the run that reports at `summaryPath` is. */
export const markPathOf = (summaryPath: string): string => `${summaryPath}.refused`;

/**
 * Mark the run in `directory` as refused, when `environment` asks it for a report. A mark that cannot be written is said and not thrown, so the guard's own error is still the run's.
 * @param environment the environment the run is in
 * @param directory the directory the run is of
 */
export function markRunRefused(environment: NodeJS.ProcessEnv = process.env, directory: string = process.cwd()): void {
  const summaryPath = environment[SUMMARY_REPORT_ENV];
  const failure = summaryPath ? failureToAppend(markPathOf(summaryPath), `${directory}\n`) : null;
  if (failure !== null) console.error(`run-refusal: cannot mark this run as refused, so check:changed may reuse its passes (run it with --fresh): ${failure}`);
}

/** Append `line` to the file at `path`, and answer why it could not, or null when it did. */
function failureToAppend(path: string, line: string): string | null {
  try {
    appendFileSync(path, line);
    return null;
  } catch (error) {
    return String(error);
  }
}

/** Whether a guard refused the run of the checkout at `root` that reports at `summaryPath`. A mark that names only other directories is not this run's. */
export function isRunRefused(summaryPath: string, root: string): boolean {
  const own = realPathOf(root);
  return textOf(markPathOf(summaryPath)).split("\n").some((line) => line !== "" && realPathOf(line) === own);
}

/** The path `path` names with its links followed, or `path` as it is when nothing is there. */
function realPathOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function textOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
