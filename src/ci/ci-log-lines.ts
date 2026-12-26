/**
 * What a red job's log says, read without the project. This file imports no code, only a type: ci-failure-class.ts reads the project's declaration when it is imported,
 * and ticket mode's pool must answer a red check on a host that declares none.
 */

import type { LogReadFlags } from "./ci-log-lines.types.ts";

/**
 * The escape character starts an ANSI control sequence: this is ECMA-48's whole CSI form, colour `ESC[31;1m` and cursor `ESC[?25l` alike.
 */
const ANSI = /\u{1B}\[[0-?]*[ -/]*[@-~]/gu;

/** The last lines of a job log that name its failure which a read keeps: a job's summary is at its end. */
export const LOG_LINES_KEPT = 200;

/**
 * A line of a job log worth quoting: an error, a failed assertion or test. The log's own noise (the checkout, the cache, `##[group]`) is not.
 * No word boundaries: `AssertionError` and `TypeError` are the lines that matter, and a boundary after `error` would skip both.
 */
export const ERROR_LINE = /error|errno|fail|assert|not ok|exception|timed? ?out|rate limit|cancell?ed|✖|✗/i;

/** Lines that match {@link ERROR_LINE} and are not the failure: a package manager's warning, a command echoed by the runner, and the exit code every failed step ends on. */
export const NOT_THE_FAILURE = /^(?:WARN\b|warn(?:ing)?\b|##\[(?:group|endgroup|command|warning)\]|##\[error\]Process completed with exit code)/i;

export const LOG_TIMESTAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z\s*/;

/**
 * A job log without its colour codes, which `gh api` only returns when told to allow them. PURE.
 * @param log the job's log text
 */
export const withoutColour = (log: string): string => log.replaceAll(ANSI, "");

/**
 * THE LINES OF A RED JOB'S LOG THAT NAME ITS FAILURE, as the board briefs a worker with them: colour codes and the runner's timestamps removed, the
 * lines of {@link ERROR_LINE} that are not {@link NOT_THE_FAILURE}, and the last {@link LOG_LINES_KEPT} of them, since a job's summary is at its end. PURE.
 * @param log the job's log text
 */
export function errorLinesOfLog(log: string): string[] {
  return withoutColour(log).split("\n").map((line) => line.replace(LOG_TIMESTAMP, "").trim()).filter((line) => ERROR_LINE.test(line) && !NOT_THE_FAILURE.test(line)).slice(-LOG_LINES_KEPT);
}

const RATE_LIMIT_OR_RUNNER_LOST = /rate limit|runner has received a shutdown signal|lost communication with the server|hosted runner .* lost|runner .* (?:was|has been) (?:lost|terminated)/i;
/**
 * The lines that say a test failed. `##[error]` is deliberately not one: the runner's own lost-runner message is an `##[error]` line.
 */
export const FAILING_ASSERTION = /AssertionError|^\s*(?:not ok\b|FAIL\b|✖|✗)/;

/**
 * `assertionsOnly` reads the rate-limit and lost-runner text from the failing assertion lines when a failing assertion is named, so a passing test that prints
 * "rate limit" beside a real failure is the test's output and not the cause. The explicit OFF, passed as the `flags` argument of
 * `readCiFailure` (`ci-failure-class.ts`), is today's classifier, which reads the whole log.
 */
export const CI_CLASS: LogReadFlags = Object.freeze({ assertionsOnly: true });

/** A network failure by its signature, which `work-gate/causes/pr-ejected.ts` also reads an install step's log by. */
export const READS_OUTSIDE = /\b(ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|ECONNREFUSED)\b|getaddrinfo|could not resolve host|unable to access '?https?:/i;

/**
 * IS THE RATE-LIMIT OR LOST-RUNNER TEXT THE CAUSE OF THIS RED CHECK. With `assertionsOnly` and a failing assertion named, only those lines are read: the text a passing test
 * prints is not the runner's. With none named the whole log is read: that is the runner that was lost before any assertion ran.
 * @param log the job's log text
 * @param flags the classifier's flags
 * @param flags.assertionsOnly whether only the failing assertion lines are read, when one is named
 */
export function isRateLimitOrLostRunner(log: string, { assertionsOnly }: LogReadFlags): boolean {
  const asserted = log.split("\n").filter((line) => FAILING_ASSERTION.test(line));
  return RATE_LIMIT_OR_RUNNER_LOST.test(assertionsOnly && asserted.length > 0 ? asserted.join("\n") : log);
}
