// @ts-check
/**
 * Why each red check of a pull request's head failed: its job's log, read through the code host's `readCheckLog`, cut to an excerpt. A log that cannot be read says so and does not fail the others.
 */
import { isRed } from "../../mcp/check-state.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { PullRecordCheck } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { instanceLeakPatterns } from "../pane-screen/pane-redact.ts";
import { logExcerpt } from "./log-excerpt.ts";
import type { ExcerptLimits } from "./log-excerpt.types.ts";
import type { CheckFailure, FailedJob } from "./read-failures.types.ts";

/** The most characters of one check's excerpt, concise and in full. */
export const EXCERPT_CHARS = 2000;
export const FULL_EXCERPT_CHARS = 12_000;

/** The most red checks whose logs are read for one answer. */
export const MAX_LOGS = 8;

/** The most cancelled checks whose logs are read beside them: a run ended at its first failure (HEY-680) leaves one among every job the cancel stopped, and only the logs tell which. */
export const MAX_CANCELLED_LOGS = 40;

/** What the toolchain's `end-run` writes in the log of the job it ends a run for, which GitHub reads as cancelled. */
const ENDED_EARLY_LINE = "##[error]ENDED EARLY: ";

/**
 * The failures of the red checks among `checks`, in their order.
 * @param codeHost the host the logs are read through
 * @param checks the checks of the pull request's head
 * @param chars the most characters of one excerpt
 */
export async function checkFailuresOf(codeHost: CodeHost, checks: readonly PullRecordCheck[], chars: number): Promise<CheckFailure[]> {
  const limits = { chars, patterns: await instanceLeakPatterns() };
  const red = checks.filter(isRed);
  const read = new Set([...red.filter((check) => !isCancelled(check)).slice(0, MAX_LOGS), ...red.filter(isCancelled).slice(0, MAX_CANCELLED_LOGS)]);
  return Promise.all(red.map((check) => failureOf(check, read.has(check) ? codeHost : null, limits)));
}

const isCancelled = (check: Pick<PullRecordCheck, "conclusion">): boolean => check.conclusion === "CANCELLED";

/**
 * The failures of `jobs` already known to have failed, such as those of a merge queue run, in their order.
 * @param codeHost the host the logs are read through
 * @param jobs the failed jobs, each with the address of its page
 * @param chars the most characters of one excerpt
 */
export async function jobFailuresOf(codeHost: CodeHost, jobs: readonly FailedJob[], chars: number): Promise<CheckFailure[]> {
  const limits = { chars, patterns: await instanceLeakPatterns() };
  return Promise.all(jobs.map((job, at) => failureOf({ ...job, conclusion: "failed" }, at < MAX_LOGS ? codeHost : null, limits)));
}

/**
 * One red check's failure.
 * @param check the red check
 * @param codeHost the host its log is read through, or null when its log is not to be read
 * @param limits how its excerpt is cut and redacted
 */
async function failureOf(check: Pick<PullRecordCheck, "name" | "conclusion" | "detailsUrl">, codeHost: CodeHost | null, limits: ExcerptLimits): Promise<CheckFailure> {
  const said = { name: check.name, conclusion: check.conclusion ?? "" };
  const none = (note: string): CheckFailure => ({ ...said, excerpt: null, note });
  if (codeHost === null) return none(logNotRead(check));
  const log = check.detailsUrl === null ? null : await readCheckLogOrNull(codeHost, check.detailsUrl);
  if (isCancelled(check) && !log?.includes(ENDED_EARLY_LINE)) return none(log === null ? "cancelled, and no log of it could be read" : "cancelled, so its log names no failure");
  if (log === null) return none("its log could not be read: its address names no job, or the host refused");
  const excerpt = logExcerpt(log, limits);
  return excerpt === "" ? none("its log is empty") : { ...said, excerpt };
}

/** Why the log of `check` was not read: it is past the limit of its kind. PURE. */
function logNotRead(check: Pick<PullRecordCheck, "conclusion">): string {
  const [limit, kind] = isCancelled(check) ? [MAX_CANCELLED_LOGS, "cancelled"] : [MAX_LOGS, "red"];
  return `log not read: only the first ${limit} ${kind} checks' logs are`;
}

/**
 * The log of the check at `url`, or null when the host cannot give it.
 * @param codeHost the host that holds the log
 * @param url the address the log is read from
 */
async function readCheckLogOrNull(codeHost: CodeHost, url: string) {
  try {
    return await codeHost.readCheckLog(url);
  } catch {
    return null;
  }
}
