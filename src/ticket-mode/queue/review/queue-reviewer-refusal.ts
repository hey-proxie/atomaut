// @ts-check
import { WAITS_ON_REVIEW, workStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import type { ReviewerNoteAt } from "../index.types.ts";
import { find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { logEvent, shortReason } from "../run-log.ts";

/**
 * The board's note on a finished run whose pull request's reviewer herdr refused to start twice for the same reason: it becomes the run's `reviewerRefused`, which reads Needs you, and a null note (herdr started
 * it, or the head moved) clears it, whatever phase the run is in. It is written only over a run that waits on a review or a merge, as the reviewer's dialog note is: one that reads Needs you for its own reason, one that failed or concluded, and one
 * that is over keep their own words. Needs you is logged once, for a note that is new. A refusal herdr repeats on every sweep is noted on its second repeat, so one that never clears reads Needs you instead of looping unasked. A round the run is in when its refusal goes would otherwise read Needs you again when it finishes, so the note is taken off whatever the run is doing. PURE.
 * @param queue the queue the run is in
 * @param key the ticket key of the run
 * @param options the reviewer's refusal in words, or null once herdr started it or the head moved, and the time the Needs you event is logged at
 * @param options.note the reviewer's refusal in words, or null once herdr started it or the head moved
 * @param options.now the time the Needs you event is logged at
 */
export function recordReviewerRefusal(queue: Queue, key: string, { note, now }: ReviewerNoteAt): Queue {
  const before = find(queue, key);
  if (before === undefined) return queue;
  if (note === null) return before.reviewerRefused === undefined ? queue : replace(queue, key, ({ reviewerRefused: _cleared, ...rest }) => rest);
  if (before.phase !== "finished" || before.reviewerRefused === note || !WAITS_ON_REVIEW.has(workStatus(before))) return queue;
  return logEvent(replace(queue, key, (entry) => ({ ...entry, reviewerRefused: note })), key, { at: now, body: { kind: "needs-you", reason: shortReason(note) ?? note } });
}
