// @ts-check
import { WAITS_ON_REVIEW, workStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import type { NoteAt } from "../review/queue-pull-heads.types.ts";
import { logEvent, shortReason } from "../run-log.ts";

/**
 * The board's note on a finished run whose pull request is approved and green and that nothing merges: it becomes the run's `mergeNote`, which reads Needs you, and a null note (the pull request is queued, merged, moved on or no longer ready) clears it,
 * whatever phase the run is in. It is written only over a run that waits on a review or a merge, as the reviewer's refusal is: one that reads Needs you for its own reason, one that failed or concluded, and one that is over keep their own words.
 * Needs you is logged once, for a note that is new. PURE.
 * An approved, green pull request that nothing merges needs a person, so the run is noted rather than handed back: its work is unchanged, so the board still watches its pull request, answers feedback on it and offers Approve and Publish, as it does for a reviewer's refusal.
 * A cleared note is taken off whatever the run is doing, since a run in a round when its note went away would otherwise read Needs you again when it finishes.
 * @param queue the queue the run is in
 * @param key the run's key in the queue
 * @param options the note text, or null to clear it, and the time the Needs you event is logged at, when given
 * @param options.note the note text, or null to clear it
 * @param options.now the time the Needs you event is logged at, when given
 */
export function recordMergeNote(queue: Queue, key: string, { note, now }: NoteAt): Queue {
  const before = find(queue, key);
  if (before === undefined) return queue;
  if (note === null) return before.mergeNote === undefined ? queue : replace(queue, key, ({ mergeNote: _cleared, ...rest }) => rest);
  if (before.phase !== "finished" || before.mergeNote === note || !WAITS_ON_REVIEW.has(workStatus(before))) return queue;
  return logEvent(replace(queue, key, (entry) => ({ ...entry, mergeNote: note })), key, { at: now, body: { kind: "needs-you", reason: shortReason(note) ?? note } });
}
