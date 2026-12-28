/**
 * rerunOn5xx reads and writes nothing, and this file names no tracker command: gh-call-ratchet.test.ts does not let a new file name one, so the write belongs in src/ticket-port/.
 * The import of ci-log-lines.ts is a leaf that reads no project declaration, because ticket mode's pool imports this file.
 */
import { ERROR_LINE, LOG_TIMESTAMP, NOT_THE_FAILURE } from "./ci-log-lines.ts";
import type { Rerun5xxDecision, RerunJob } from "./ci-rerun-on-5xx.types.ts";

/** A GitHub server error as the last error line names it: `HTTP 5xx`, or the `Server Error` text `gh` prints. A 4xx is the caller's own mistake and stays `owner`. */
const SERVER_ERROR = /\bHTTP 5\d\d\b|\bServer Error\b/;

/**
 * THE DECISION. `rerun` only when the job failed, this head has had no rerun, and its last error line is a GitHub 5xx; anything else is `owner`, today's route.
 * The once bound is the run's own attempt count: a rerun makes attempt 2, so the caller passes rerunsOnThisHead from it, and a second red on the head is the owner's.
 * @param given the job's log, its conclusion and whether this head has been rerun
 * @param given.log the job's log text
 * @param given.conclusion the job's conclusion, null when none
 * @param given.rerunsOnThisHead whether this head has been rerun already
 */
export function rerunOn5xx({ log, conclusion, rerunsOnThisHead }: RerunJob): Rerun5xxDecision {
  if (conclusion !== "failure") return { action: "owner", reason: `the job concluded ${conclusion ?? "nothing"}, not failure` };
  if (rerunsOnThisHead) return { action: "owner", reason: "this head has been rerun already" };
  const last = lastErrorLine(log);
  if (last === null) return { action: "owner", reason: "the log names no error" };
  if (!SERVER_ERROR.test(last)) return { action: "owner", reason: "the last error is not a GitHub 5xx" };
  return { action: "rerun", reason: `the last error is a GitHub 5xx: ${last}` };
}

/**
 * The last line of a job's log that names the failure, read the way `ci-failure-class` reads it: an error-looking line that is not a warning, an echoed command or the runner's exit-code summary.
 * @param log the job's log text
 */
export function lastErrorLine(log: string): string | null {
  const lines = log.split("\n").map((line) => line.replace(LOG_TIMESTAMP, "").trim()).filter((line) => ERROR_LINE.test(line) && !NOT_THE_FAILURE.test(line));
  return lines.at(-1) ?? null;
}
