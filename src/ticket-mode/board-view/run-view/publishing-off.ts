// @ts-check
/** Pure. */
import { PUBLISHING_OFF_LINE } from "../pull-reviews/pull-review-state.ts";
import { isPublishable } from "../pull-status-and-notes/publish-offers.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import type { Publishing } from "./publishing-off.types.ts";

/**
 * The one line a run says about publishing: "publishing off" for a run that would be offered for Publish (`publishable`, by the machine's `when`) on a machine whose publisher is installed and disabled
 * (`off`). A machine with no publisher (`none`) shows nothing extra, and one whose publisher is on has its Publish controls instead.
 * @param entry the queue entry the run belongs to
 * @param publishing the publish run and when this machine publishes
 * @param publisher the publisher state from `/api/config`
 */
export function publishingOffLine(entry: ViewEntry, publishing: Publishing, publisher: string | undefined): string | null {
  return publisher === "off" && isPublishable(entry, publishing.publish, publishing.publishWhen) ? PUBLISHING_OFF_LINE : null;
}
