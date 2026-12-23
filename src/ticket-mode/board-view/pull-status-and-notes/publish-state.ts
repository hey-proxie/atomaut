/** Whether the board's publish run is posting a given run, and the words the board shows about publishing. */
import type { RunStatus, ViewEntry } from "../view-types-and-filters.ts";

/** The fields of the board's publish run that the page reads: its workspace and pane are set once it runs, and dropped when it ends. */
export type ViewPublish = Readonly<{ keys: readonly string[]; phase: string; failure?: string; workspace?: string; pane?: string }>;

/**
 * Whether the publish run is still to finish: queued, starting or running.
 * @param publish the board's publish run, when there is one
 */
export const isPublishing = (publish: ViewPublish | undefined): boolean => publish !== undefined && publish.phase !== "finished";

/**
 * Whether the publish run still to finish is the one posting this run's pull requests.
 * @param entry the run
 * @param publish the board's publish run, when there is one
 */
export const isBeingPublished = (entry: ViewEntry, publish: ViewPublish | undefined): boolean =>
  isPublishing(publish) && publish?.keys.includes(entry.ticket.key) === true;

/** The outcomes whose pull requests are out of draft: what a machine that publishes before review can publish while they await review. */
const OUT_OF_DRAFT: ReadonlySet<string> = new Set(["reviewed", "ready-pr"]);

/**
 * Whether a run is awaiting review on pull requests out of draft: the runs besides Ready to merge that a machine publishing before review posts, and that {@link shownStatus} shows as Publishing meanwhile.
 * @param entry the run
 * @param status the run's status, as {@link workStatus} reads it
 */
export const awaitsReviewOutOfDraft = (entry: ViewEntry, status: RunStatus): boolean =>
  (status === "awaiting-review" || status === "not-merging") && OUT_OF_DRAFT.has(entry.outcome?.kind ?? "");

/** The Publish button's words for `count` ticked runs. */
export const publishLabel = (count: number): string => `Publish selected (${count})`;

/**
 * What the Board says about the last publish run: that it is under way, or why it failed. Null once it published, and when there is none.
 * @param publish the board's publish run, when there is one
 */
export function publishNote(publish: ViewPublish | undefined): string | null {
  if (publish === undefined) return null;
  const runs = `${publish.keys.length} run${publish.keys.length === 1 ? "" : "s"}`;
  if (isPublishing(publish)) return `Publishing ${runs}`;
  return publish.failure === undefined ? null : `Publishing ${runs} failed: ${publish.failure}`;
}
