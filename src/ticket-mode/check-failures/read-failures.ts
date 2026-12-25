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
import type { CheckFailure } from "./read-failures.types.ts";

/** The most characters of one check's excerpt, concise and in full. */
export const EXCERPT_CHARS = 2000;
export const FULL_EXCERPT_CHARS = 12_000;

/** The most red checks whose logs are read for one answer. */
export const MAX_LOGS = 8;

/**
 * The failures of the red checks among `checks`, in their order.
 * @param codeHost the host the logs are read through
 * @param checks the checks of the pull request's head
 * @param chars the most characters of one excerpt
 */
export async function checkFailuresOf(codeHost: CodeHost, checks: readonly PullRecordCheck[], chars: number): Promise<CheckFailure[]> {
  const limits = { chars, patterns: await instanceLeakPatterns() };
  return Promise.all(checks.filter(isRed).map((check, at) => failureOf(check, at < MAX_LOGS ? codeHost : null, limits)));
}

/**
 * The failures of `jobs` already known to have failed, such as those of a merge queue run, in their order.
 * @param codeHost the host the logs are read through
 * @param jobs the failed jobs, each with the address of its page
 * @param chars the most characters of one excerpt
 */
export async function jobFailuresOf(codeHost: CodeHost, jobs: readonly Readonly<{ name: string; detailsUrl: string }>[], chars: number): Promise<CheckFailure[]> {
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
  if (check.conclusion === "CANCELLED") return none("cancelled, so its log names no failure");
  if (codeHost === null) return none(`log not read: only the first ${MAX_LOGS} red checks' logs are`);
  const log = check.detailsUrl === null ? null : await readCheckLogOrNull(codeHost, check.detailsUrl);
  if (log === null) return none("its log could not be read: its address names no job, or the host refused");
  const excerpt = logExcerpt(log, limits);
  return excerpt === "" ? none("its log is empty") : { ...said, excerpt };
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
