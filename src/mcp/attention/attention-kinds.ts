/** The kinds of item, and where a kind stands in the list. */
import type { AttentionItem } from "../needs-attention.types.ts";

/** The kinds of item, most urgent first: the order the list is in. */
export const ATTENTION_KINDS = [
  "session-ask", "trust-defect", "needs-you", "person-check", "claude-login", "repo-held", "request-failed", "followed-pull", "review-hold-failed", "run-frozen", "reviewer-missing", "store-restarted", "dashboard-not-installed", "github-allowance-low", "github-allowance-unread", "pressure-cause", "idle-at-prompt", "tracker-full", "findings-backlog", "crashed", "reviewer-stalled", "not-merging", "round-not-done", "approval-not-covering-head", "unread-pull", "workflow-not-starting", "not-starting", "short-run-waiting", "release-failed", "scheduled-run-failed", "scheduled-run-no-machine", "auto-update-stopped", "failure-repeats", "queue-held", "queue-stalled", "unblocked-idle", "target-missed", "ticketless-pull", "followed-pull-waiting", "stalled", "long-wait", "person-check-parked", "board-load", "idle-fill-cap", "filing-held", "pull-conflict", "pull-red",
] as const;

export type AttentionKind = (typeof ATTENTION_KINDS)[number];

/**
 * Where an item stands in the list: the place of its kind, as {@link rankOf} says it. PURE.
 * @param item the item to place
 */
export const rank = (item: AttentionItem): number => rankOf(item.kind);

/**
 * Whether an item is of a kind this version does not know, so that it is listed last of all: 1 for such an item, else 0. PURE.
 * @param item the item to test
 */
export const unknown = (item: AttentionItem): number => (rank(item) === ATTENTION_KINDS.length ? 1 : 0);

/** Where items of `kind` stand in the list: its place in {@link ATTENTION_KINDS}, or last for a kind a newer board serves that this version does not know (A11-542), never first. PURE. */
function rankOf(kind: string): number {
  const place = ATTENTION_KINDS.indexOf(kind as AttentionKind);
  return place === -1 ? ATTENTION_KINDS.length : place;
}
