/**
 * The approval clock: since when a pull request has been approved, and the p90 of approval-to-queue over the newest merged ones of each repository.
 */

import { mergedWindowOf } from "../../ticket-port/approved-unqueued-reads.ts";
import type { ApprovedSinceOptions, MergedNodesInput, MergedPr, RepositoryP90, ReviewRead, Run } from "../approved-unqueued.types.ts";

export const MINUTE_MS = 60_000;

const P90 = 0.9;

/** The target for approval-to-queue (#4970): the p90 is over it when it is MORE than this. */
export const P90_TARGET_MINUTES = 5;

/** How many merged pull requests per repository the p90 is over. */
export const MERGED_WINDOW = 40;

/** How many recently UPDATED merged pull requests are read to find the newest {@link MERGED_WINDOW} by merge time: GraphQL cannot order merged pull requests by `mergedAt`. */
const MERGED_READ = 60;

const submittedOf = (review: ReviewRead): number => Date.parse(String(review?.submittedAt ?? review?.submitted_at ?? ""));

/**
 * One repository's p90, `null`-valued with the reason when the read was refused: an unreadable window is unread and never a 0.
 * @param repository the repository whose merged pull requests are read
 * @param run the seam that runs one gh command
 */
export function readRepositoryP90(repository: string, run: Run): RepositoryP90 {
  try {
    return repositoryP90(repository, mergedNodesOf({ repo: repository, run }));
  } catch (error) {
    return { repo: repository, measured: 0, of: 0, p90Minutes: null, overTarget: null, why: String((error as Error)?.message ?? error).split("\n", 1)[0].slice(0, 120) };
  }
}

/**
 * PURE. The p90 of the newest {@link MERGED_WINDOW} merged pull requests of one repository, with how many of them could be measured.
 * @param repository the repository the pull requests belong to
 * @param merged the merged pull requests read for it, in any order
 */
export function repositoryP90(repository: string, merged: MergedPr[]): RepositoryP90 {
  const newest = [...merged].filter((pr) => Number.isFinite(Date.parse(String(pr.mergedAt ?? ""))))
    .toSorted((a, b) => Date.parse(String(b.mergedAt)) - Date.parse(String(a.mergedAt))).slice(0, MERGED_WINDOW);
  const minutes = newest.map(approvalToQueueMinutes).filter((value): value is number => value !== null);
  const p90Minutes = p90Of(minutes);
  return { repo: repository, measured: minutes.length, of: newest.length, p90Minutes, overTarget: p90Minutes === null ? null : p90Minutes > P90_TARGET_MINUTES };
}

/**
 * NEAREST-RANK p90 (the value at ceil(0.9 n) of the sorted list), so it is always a measured value and never an interpolated one; `null` for none.
 * @param values the minutes to take the p90 of
 */
export function p90Of(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * P90) - 1)];
}

/**
 * PURE. Approval-to-queue of ONE merged pull request in minutes, or `null` when it cannot be measured: no queue entry (merged by hand, not through the queue), or no approval at
 * or before the first one. A negative interval is not a wait (auto-merge enabled, then approved, then queued by the platform at the approval), so it reads 0.
 * The clock STARTS at the approval and so includes a check that was still running at the approval: the row's figure is approval-to-queue, and says so in the comment.
 * @param pr the merged pull request
 */
export function approvalToQueueMinutes(pr: MergedPr): number | null {
  const entries = (pr.queuedAt ?? []).map((at) => Date.parse(String(at))).filter(Number.isFinite);
  if (entries.length === 0) return null;
  const queued = Math.min(...entries);
  const approved = approvedSince(pr.reviews, { until: queued });
  return approved === null ? null : Math.max(0, (queued - approved) / MINUTE_MS);
}

/**
 * WHEN THE PULL REQUEST BECAME APPROVED: the first APPROVED review after the last verdict that took the approval away (CHANGES_REQUESTED or DISMISSED), so a second approver
 * arriving later does not restart the clock and a re-approval after a refusal does. `until` ends the walk (the queue entry, for a merged pull request). `null` is "no approval
 * stands in what was read", which is not a time.
 * @param reviews the pull request's reviews as read, in any order
 * @param options the optional end of the walk
 * @param options.until the time in milliseconds after which a review is not read
 */
export function approvedSince(reviews: ReviewRead[] | undefined, { until = Infinity }: ApprovedSinceOptions = {}): number | null {
  const dated = (Array.isArray(reviews) ? reviews : []).map((review) => ({ state: String(review?.state ?? "").toUpperCase(), at: submittedOf(review) }))
    .filter(({ at }) => Number.isFinite(at) && at <= until)
    .toSorted((a, b) => a.at - b.at);
  let since: number | null = null;
  for (const { state, at } of dated) {
    if (state === "APPROVED") since ??= at;
    else if (state === "CHANGES_REQUESTED" || state === "DISMISSED") since = null;
  }
  return since;
}

function mergedNodesOf({ repo, run }: MergedNodesInput): MergedPr[] {
  const nodes = mergedWindowOf({ repo, window: MERGED_READ, run });
  if (!Array.isArray(nodes)) throw new TypeError("the merged list is not a list");
  return nodes;
}
