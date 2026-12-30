// @ts-check
import { pullLabel } from "../pull-label.ts";
import { openPulls, type ViewEntry } from "../view-types-and-filters.ts";
import type { PullRead } from "./pull-review-state.types.ts";

/** How a reviewer-dialog note reads once written: the board recognises its own `handedBack` by this form, as it does a stale block's, and clears no other. */
export const REVIEWER_DIALOG_LINE = /the reviewer of .+ stopped on a dialog it cannot answer: ".*": a person answers it in herdr/;

/** Whether `text` is a reviewer-dialog note the board wrote. PURE. */
export const isReviewerDialogNote = (text: string | undefined): boolean => text !== undefined && REVIEWER_DIALOG_LINE.test(text);

/**
 * The note for a run whose open pull requests have a reviewer stopped on a dialog the board cannot answer: one sentence for each such pull request naming it and the dialog's first line, or null when none has. PURE.
 * A reviewer that herdr shows blocked on such a dialog is waiting on a person, and nothing else says so; the run that holds the pull request reads Needs you from this note, and the reviewer's workspace stays open for the person to answer it in herdr.
 * @param entry the run whose open pull requests are checked
 * @param reads the pool's read of each pull request, keyed by its URL; a pull request with no read has no dialog as far as anyone knows
 */
export function reviewerDialogNote(entry: ViewEntry, reads: ReadonlyMap<string, PullRead>): string | null {
  const stopped = openPulls(entry).flatMap(({ url }) => {
    const dialog = reads.get(url)?.dialog;
    return dialog === undefined ? [] : `the reviewer of ${pullLabel(url)} stopped on a dialog it cannot answer: "${dialog}": a person answers it in herdr`;
  });
  return stopped.length === 0 ? null : stopped.join("; ");
}
