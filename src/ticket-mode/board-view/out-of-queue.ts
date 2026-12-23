// @ts-check
import { pullLabel } from "./pull-label.ts";
import { speaksOfMerge } from "./pull-readiness.ts";
import { shortHead } from "./pull-review-state.ts";
import { isParked } from "./pull-status-and-notes.ts";
import { openPulls, type PullHead, type ViewEntry } from "./view-types-and-filters.ts";

const MINUTE_MS = 60_000;

/** Why a pull request is out of the queue: auto-merge is on and GitHub reads it BLOCKED, or auto-merge is not on. */
export type OutOfQueueWhy = "armed-blocked" | "unarmed";

/** One pull request of a run stuck out of the merge queue: its address, its head as the watch recorded it, when the stamp began, and why. */
export type OutOfQueuePull = Readonly<{ url: string; head: PullHead; since: number; why: OutOfQueueWhy }>;

/**
 * The open pull requests of a finished run that is meant to merge (not a draft) and is not parked, which have been approved and out of the merge queue, armed and BLOCKED or not armed, for more than `minutes`. Exactly `minutes` is not more.
 * PURE.
 * @param entry the run whose pull requests are read
 * @param now the current time, in milliseconds
 * @param minutes how long a pull request may stay out of the queue before it is listed, in minutes
 */
export function outOfQueuePulls(entry: ViewEntry, now: number, minutes: number): readonly OutOfQueuePull[] {
  if (!speaksOfMerge(entry) || isParked(entry)) return [];
  return openPulls(entry).flatMap(({ url }) => {
    const head = entry.pullHeads?.[url];
    const stamp = head === undefined ? null : stampOf(head);
    return head === undefined || stamp === null || now - stamp.since <= minutes * MINUTE_MS ? [] : [{ url, head, ...stamp }];
  });
}

/**
 * The stamp a head carries and what it means, or null when it carries none. PURE.
 * @param head the pull request's head, as the watch recorded it
 */
function stampOf(head: PullHead): Readonly<{ since: number; why: OutOfQueueWhy }> | null {
  if (head.armedBlockedSince !== undefined) return { since: head.armedBlockedSince, why: "armed-blocked" };
  return head.unarmedSince === undefined ? null : { since: head.unarmedSince, why: "unarmed" };
}

/**
 * The board's words for one pull request stuck out of the merge queue: the pull request, its head and why, with the checks that have not passed when it is BLOCKED. PURE.
 * @param pull the pull request stuck out of the merge queue
 * @param pull.url the pull request's address
 * @param pull.head the head the watch recorded for it
 * @param pull.why why it is out of the queue
 */
export function outOfQueueWords({ url, head, why }: Pick<OutOfQueuePull, "url" | "head" | "why">): string {
  const named = `${pullLabel(url)} at ${shortHead(head.head)}`;
  if (why === "unarmed") return `${named} is approved and auto-merge is not on for it`;
  const pending = head.pending ?? [];
  return `${named} is approved and armed, and GitHub reads it BLOCKED: ${pending.length === 0 ? "no required check is running" : `checks not passed: ${pending.join(", ")}`}`;
}
