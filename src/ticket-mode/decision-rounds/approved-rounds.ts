/**
 * A queued review round whose open pull requests are approved goes ahead of the new tickets of its priority (HEY-325). The reviews of a queued run are not saved with it, so the round is marked from what the pool's last look saw, and the start
 * order reads the mark. No request is made.
 *
 * @module
 */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { update } from "../pool/pool-state.ts";
import { type Entry, type Queue, replace } from "../queue/queue-entries-and-outcomes.ts";
import { queuedRounds } from "../queue/rounds/queue-round-pulls.ts";
import type { Approval } from "./approved-rounds.types.ts";

/**
 * Mark each queued round whose every open pull request the pool's last look saw approved, and unmark one a look says is not.
 *
 * @param context the pool
 */
export function markApprovedRounds(context: PoolContext): void {
  for (const entry of queuedRounds(context.store.get())) bringUpToDate(context, entry);
}

/**
 * Writes on the round `entry` of the pool `context` what its last look says of its approval, when that differs from the mark.
 * @param context the pool
 * @param entry the round's run
 */
function bringUpToDate(context: PoolContext, entry: Entry): void {
  const approval = approvalOf(context, entry);
  const { key } = entry.ticket;
  if (approval === "approved" && entry.approvedPulls !== true) update(context, (queue) => marked(queue, key));
  if (approval === "not approved" && entry.approvedPulls === true) update(context, (queue) => unmarked(queue, key));
}

/**
 * What the pool last saw of the reviews of the open pull requests of the round `entry`.
 * @param context the pool
 * @param entry the round's run
 */
function approvalOf(context: PoolContext, entry: Entry): Approval {
  const reads = openPulls(entry).map(({ url }) => context.pullReads.get(url));
  if (reads.some((read) => read !== undefined && read.verdict !== "approved")) return "not approved";
  return reads.length > 0 && reads.every((read) => read !== undefined) ? "approved" : "unread";
}

/** `queue` with the run of `key` marked as an approved round. PURE. */
const marked = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => ({ ...entry, approvedPulls: true }));

/** `queue` with the approved mark of the run of `key` gone. PURE. */
const unmarked = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => withoutKeys(entry, "approvedPulls"));
