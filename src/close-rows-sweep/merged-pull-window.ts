/**
 * The pull requests merged into `main` within the window, read again on a transient 5xx.
 * Imports are relative: the close job runs with no install or build.
 */

import { readMergedPullRequests } from "../ticket-port/rows-since.ts";
import { gh } from "./code-host-call.ts";
import type { FailedAttempt, MergedPr, Pause, ReadAttempt } from "./merged-pull-window.types.ts";

/** The merged-PR read is tried this many times in all when GitHub answers a transient 5xx, since one 502 on it once failed the job. */
export const MERGED_READ_ATTEMPTS = 3;

/**
 * Waits synchronously, since main is synchronous; a retry that returned at once would meet the same 502.
 * @param ms the wait in milliseconds
 */
const sleepMs = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Only a 5xx can change on a second read: a 4xx is the request itself, and asking again gets the same answer. */
const TRANSIENT_5XX = /\bHTTP 5\d\d\b/;

/**
 * Reads again on a transient 5xx, at most MERGED_READ_ATTEMPTS times in all. Any other failure is thrown on its first attempt, unchanged.
 * When every attempt fails, the throw names the attempts, so the CANNOT ASK line does not read like one 502 that was never tried twice.
 * @template T
 * @param read the read to attempt
 * @param pause the wait before the next attempt; a test passes a no-op
 */
export function readWithRetry<T>(read: ReadAttempt<T>, pause: Pause = sleepMs): T {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return read();
    } catch (error) {
      noteFailedAttempt({ cause: error, attempt, pause });
    }
  }
}

function noteFailedAttempt({ cause, attempt, pause }: FailedAttempt): void {
  const message = Error.isError(cause) ? cause.message : String(cause);
  if (!TRANSIENT_5XX.test(message)) throw cause;
  if (attempt >= MERGED_READ_ATTEMPTS) throw new Error(`all ${attempt} attempts failed, the last with: ${message}`);
  console.log(`SWEEP: the merged-PR read answered a transient 5xx on attempt ${attempt} of ${MERGED_READ_ATTEMPTS} -- reading again.`);
  pause(attempt * 1000);
}

/**
 * The switch, flag sweep.retryTransient, shipped OFF: CI sets it in the environment of the closeRows job, because a CI runner has no machinery-canary.json to read a flag from.
 * Any value but 1 is today's single read, byte for byte.
 * @param environment the environment to read the switch from
 */
export function isRetryTransientOn(environment: Record<string, string | undefined> = process.env): boolean {
  return environment.SWEEP_RETRY_TRANSIENT === "1";
}

/**
 * Every PR merged into main within the last windowMinutes, read as a connection from GitHub's own list of merged pull requests, never inferred from a commit range.
 * It is not a GitHub search, whose allowance the installation spends. Only merged PRs are listed, so a PR that never merged cannot close its row.
 * @param repository the repository as owner/name
 * @param windowMinutes how far back the merge must be, in minutes
 */
export function mergedPrsInWindow(repository: string, windowMinutes: number): MergedPr[] {
  const since = new Date(Date.now() - windowMinutes * 60_000).toISOString();
  return readMergedPullRequests({ repo: repository, select: "number", run: gh, base: "main", window: { since } }).map((pr) => ({ number: Number(pr.number) }));
}
