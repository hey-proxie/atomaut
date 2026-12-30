/** Whether a run can be ticked for Publish, and whether its work has reached the point this machine publishes at. */
import { DEFAULT_PUBLISH_WHEN, type PublishWhen } from "../publish-when.ts";
import { isWaitingOnlyOnReview } from "../pull-requests/pull-readiness.ts";
import { openPulls, type ViewEntry } from "../view-types-and-filters.ts";
import { isParked } from "../waits/crashed-blockers.ts";
import { isAwaitingReviewOutOfDraft, isBeingPublished } from "./publish-state.ts";
import type { ViewPublish } from "./publish-state.types.ts";
import { workStatus } from "./status-and-holds.ts";

/**
 * Whether a run can be ticked for Publish: its work reaches the point this machine publishes at ({@link doesReachPublish}), by default once it is Ready to merge. A published run, a parked one, and one the
 * publish run in progress holds are not. `queuePublish` asks the same, so the board never offers what the server refuses.
 * @param entry the run
 * @param publish the board's publish run, when there is one
 * @param when when this machine publishes
 */
export const isPublishable = (entry: ViewEntry, publish?: ViewPublish, when: PublishWhen = DEFAULT_PUBLISH_WHEN): boolean =>
  doesReachPublish(entry, when) && !isParked(entry) && !isBeingPublished(entry, publish);

/**
 * Whether a run's work reaches the point this machine publishes at: Ready to merge under either setting, and, under `awaiting-review`, a run out of draft (`reviewed` or `ready-pr`) whose open pull requests
 * were all read and wait on their review and nothing else ({@link isWaitingOnlyOnReview}). A draft never does: nothing reaches the channel before a person approved it.
 * @param entry the run
 * @param when when this machine publishes
 */
function doesReachPublish(entry: ViewEntry, when: PublishWhen): boolean {
  const status = workStatus(entry);
  if (status === "ready-to-merge") return true;
  return when === "awaiting-review" && isAwaitingReviewOutOfDraft(entry, status) && openPulls(entry).length > 0 && isWaitingOnlyOnReview(entry);
}
