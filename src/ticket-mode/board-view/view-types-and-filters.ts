import type { OpenPullsOwner, PullsOwner, UrlHolder } from "./view-types-and-filters.types.ts";

export type { WaitOn } from "./view-entry-types.types.ts";
export type { ViewEntry } from "./view-entry-types.types.ts";
export type { ViewEdit } from "./view-entry-types.types.ts";
export type { ViewBlocker } from "./view-entry-types.types.ts";
export type { StartPlace } from "./view-entry-types.types.ts";
export type { StackBaseRecord } from "./view-entry-types.types.ts";
export type { PullRef } from "./view-entry-types.types.ts";
export type { PullHead } from "./view-entry-types.types.ts";
export type { CheckHead } from "./view-entry-types.types.ts";
export type { AfterMergeLine } from "./view-entry-types.types.ts";

/** Every status, in the order the filters list them: what needs a person first, what is settled last. */
export const RUN_STATUSES = [
  { status: "needs-you", label: "Needs you" },
  { status: "talking", label: "Talking" },
  { status: "working", label: "In progress" },
  { status: "waiting", label: "Waiting" },
  { status: "planning", label: "Planning" },
  { status: "reviewing", label: "Reviewing" },
  { status: "blocked", label: "Blocked" },
  { status: "queued", label: "Queued" },
  { status: "awaiting-review", label: "Awaiting review" },
  { status: "not-merging", label: "Approved, not merging" },
  { status: "ready-to-merge", label: "Ready to merge" },
  { status: "publishing", label: "Publishing" },
  { status: "published", label: "Published" },
  { status: "checked", label: "Checked" },
  { status: "completed", label: "Completed" },
  { status: "failed", label: "Failed" },
  { status: "cancelled", label: "Cancelled" },
] as const;

/**
 * Outcomes that hand the ticket back to a person: the worker could not decide, the work belongs elsewhere, or it stopped without saying. The
 * board shows such a run as Needs you, and the pool parks it rather than closing its workspace, so the person can answer the agent there.
 */
export const HANDED_BACK: ReadonlySet<string> = new Set(["needs-human", "wrong-repo", "no-outcome"]);

/**
 * Outcomes after which the run needs nothing more: the worker checked the ticket and found nothing to change (`checked`), the worker verified the
 * ticket is finished and the board completed it (`done`, A11-91), or a planning run wrote its plan (`planned`). Nobody answers such a run, so the
 * pool closes its workspace as soon as the outcome is recorded, and it is not retried. Unlike {@link HANDED_BACK}, it never reads as Needs you.
 */
export const CONCLUDED: ReadonlySet<string> = new Set(["checked", "done", "planned"]);

/** Outcomes that are a run's result, pull requests to show for it: a draft one, or one a review run saw through its review. */
export const RESULT_KINDS: ReadonlySet<string> = new Set(["draft-pr", "ready-pr", "reviewed"]);

/**
 * The run's pull requests that are still open, as last read: neither merged nor closed.
 * @param entry the queue entry whose pull requests are listed
 */
export function openPulls<T extends UrlHolder>(entry: OpenPullsOwner<T>): T[] {
  return pullsOf(entry).filter(({ url }) => entry.pullStates?.[url] !== "merged" && entry.pullStates?.[url] !== "closed");
}

/**
 * The pull requests a run is about: its result's, or, for a review run that has none yet, the ones the person approved; and the ones the run opened while it ran that those do not name (A11-358), so a pull request it opened in another
 * repository is the run's even when its outcome leaves it out.
 * @param entry the queue entry the pull requests belong to
 */
export function pullsOf<T extends UrlHolder>(entry: PullsOwner<T>): readonly T[] {
  const { outcome } = entry;
  const named = outcome !== undefined && RESULT_KINDS.has(outcome.kind) ? (outcome.prs ?? []) : (entry.review ?? []);
  const unnamed = (entry.opened ?? []).filter(({ url }) => named.every((pull) => pull.url !== url));
  return unnamed.length === 0 ? named : [...named, ...unnamed];
}
