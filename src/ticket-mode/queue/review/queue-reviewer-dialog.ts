// @ts-check
import { isReviewerDialogNote } from "../../board-view/pull-reviews/reviewer-dialog-note.ts";
import type { ReviewerNoteAt } from "../index.types.ts";
import { type Queue } from "../queue-entries-and-outcomes.ts";
import { recordHandedBackNote } from "./queue-pull-heads.ts";

/**
 * The board's note on a finished run whose pull request has a reviewer stopped on a dialog it cannot answer (`reviewerDialogNote`): it becomes the run's `handedBack`, which reads Needs you, and a null note (the next look
 * found no dialog) clears a `handedBack` this wrote, recognised by its sentence form. It never replaces another `handedBack`, and it is written only over a run that waits on a review or a merge: one that reads Needs you for
 * its own reason, one that failed or concluded, and one that is over keep their own words. PURE.
 * @param queue the queue holding the run
 * @param key the ticket key of the run the note is for
 * @param options the reviewer-dialog note, and the time the note is recorded at, when given
 * @param options.note the reviewer-dialog note, or null when the next look found no dialog
 * @param options.now the time the note is recorded at, when given
 */
export const recordReviewerDialog = (queue: Queue, key: string, { note, now }: ReviewerNoteAt): Queue => recordHandedBackNote(queue, key, { note, isOwn: isReviewerDialogNote, now });
