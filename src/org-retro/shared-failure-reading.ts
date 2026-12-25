/**
 * The red PRs the gate held for a shared failure and released, and the shared-failure incidents closed as not the same failure, read from the gate's log lines and the closed rows.
 */
import type { FailureEvent } from "../failures/failure-ledger.types.ts";
import { utcDate } from "./retro-window-and-journal-patterns.ts";

/** The gate's `ci-shared-failure: holding N red order(s) of a shared failure: <subjects>` line (`ci-failure-class.ts`), whose subjects are space-separated. */
const SHARED_HOLD = /^ci-shared-failure: holding \d+ red order\(s\) of a shared failure:((?: \S+)*)$/;

/** The gate's `ci-shared-failure: released N red order(s), their hold is over: <subject> (<why>)...` line. */
const SHARED_RELEASE = /^ci-shared-failure: released \d+ red order\(s\), their hold is over:((?: \S+ \((?:closed|expired|unrecorded)\))*)$/;

const RELEASED_SUBJECT = /(\S+) \((?:closed|expired|unrecorded)\)/g;

/** The failure-ledger class keys of the two shared-failure counts (agent-org#997). Not in `FAILURE_KINDS`, for the reason `CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND` (`failure-ledger.ts`) states. */
export const SHARED_FAILURE_HELD_KIND = "shared-failure-held-then-released";

export const SHARED_FAILURE_NOT_SAME_KIND = "shared-failure-not-same";

/** One red PR the gate held for a shared-failure incident and then released, at the release line's time. */

export type SharedFailureWake = { subject: string; at: number };

/** One shared-failure incident row closed as "not the same failure", at its closing time. */
export type NotSameFailureClosure = { number: number; closedAt: number };

/** The two counts the report prints. `null` is a read nobody could make (`unknown`, never 0). */
export type SharedFailures = { wakes: SharedFailureWake[] | null; notSameFailure: NotSameFailureClosure[] | null };

/**
 * The ledger events of the two counts: one per wake (a PR and the day it was released) and one per closure (the row), so each is one incident.
 * @param given the two shared-failure counts
 * @param given.wakes the red PRs held then released, or null when unread
 * @param given.notSameFailure the incidents closed as not the same failure, or null when unread
 */
export function sharedFailureEvents({ wakes, notSameFailure }: SharedFailures): FailureEvent[] {
  return [
    ...(wakes ?? []).map(({ subject, at }) => ({ classKey: SHARED_FAILURE_HELD_KIND, ref: `${subject} ${utcDate(at)}` })),
    ...(notSameFailure ?? []).map(({ number }) => ({ classKey: SHARED_FAILURE_NOT_SAME_KIND, ref: `#${number}` })),
  ];
}

/**
 * THE RED-PR WAKES HELD THEN RELEASED (agent-org#997, split from #5098): a red PR the gate HELD for a shared-failure incident and later RELEASED, read from the gate's own
 * log lines, which `ci-failure-class.ts` writes as the hold happens. The journal is the record of what the gate SAID, so the count is what the org did.
 * A PR is counted ONCE per window, however many holds it had: a PR held, released and held again is one red PR. A release with no hold before it inside the
 * window is not counted, because its hold began before the window and this window did not see it held.
 * @param lines @returns {SharedFailureWake[]} in the order they were released
 */
export function sharedFailureWakes(lines: { at: number; message: string; }[]): SharedFailureWake[] {
  const held = new Set<string>();
  const wakes: SharedFailureWake[] = [];
  for (const { at, message } of lines) {
    for (const subject of SHARED_HOLD.exec(message)?.[1].split(" ").filter(Boolean) ?? []) held.add(subject);
    for (const [, subject] of SHARED_RELEASE.exec(message)?.[1].matchAll(RELEASED_SUBJECT) ?? []) recordRelease({ subject, at }, { held, wakes });
  }
  return wakes;
}

function recordRelease(wake: SharedFailureWake, { held, wakes }: { held: Set<string>; wakes: SharedFailureWake[]; }): void {
  if (!held.delete(wake.subject)) return;
  if (!wakes.some((counted) => counted.subject === wake.subject)) wakes.push(wake);
}

/**
 * THE SHARED-FAILURE INCIDENTS CLOSED AS "NOT THE SAME FAILURE" (agent-org#997): a closed `ci-shared-failure` row whose closing comment says so, closed inside the window.
 * NOTHING IN THE CODE WRITES THAT SENTENCE: the closer writes it by hand, so the match is on its words, case-blind. A row with no readable closing time is not counted.
 * @param rows the closed rows, each with its comments
 * @param window the window the closings must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 * @returns the closings, each with its row number and closing time
 */
export function notSameFailureClosures(rows: { number: number; closedAt?: string | null; comments?: { body?: string; }[]; }[], { since, until }: { since: number; until: number; }): NotSameFailureClosure[] {
  return rows.flatMap((row) => {
    const closedAt = Date.parse(row.closedAt ?? "");
    if (!(closedAt >= since && closedAt <= until)) return [];
    return (row.comments ?? []).some((comment) => /not the same failure/i.test(comment.body ?? "")) ? [{ number: row.number, closedAt }] : [];
  });
}
