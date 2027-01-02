// @ts-check
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { isStaleBlockNote } from "../../board-view/pull-reviews/stale-block.ts";
import { WAITS_ON_REVIEW, workStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { type Entry, find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { movedScope } from "../rounds/round-scope.ts";
import { logEvent, logOf, shortReason } from "../run-log.ts";
import type { HandedBackNoteAt, NoteAt, NoteWrite, OutcomeHeadsMove, PullHeadsAt, VerdictEvent } from "./queue-pull-heads.types.ts";
import { settleStandoff } from "./queue-standoff.ts";

/**
 * Record the commit each open pull request of a finished run was at when it ended, by URL (A11-153). Kept on top of what is there, so a URL not read keeps its head.
 * A `needs-human` run's pull request head at its end, compared with its head now, is how the board tells that its question was answered (`pull-answer.ts`).
 * @param queue the queue holding the finished run
 * @param key the ticket key of the finished run
 * @param heads the commit each open pull request was at, by URL
 */
export function recordOutcomeHeads(queue: Queue, key: string, heads: Readonly<Record<string, string>>): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, outcomeHeads: { ...entry.outcomeHeads, ...heads } } : entry));
}

/**
 * Record the open pull requests a finished `needs-human` run ended with changes requested at their head (A11-258), by URL with that head: none records nothing, so a run that stopped on something else carries no record.
 * @param queue the queue holding the finished run
 * @param key the ticket key of the finished run
 * @param blocks the head of each pull request with changes requested, by URL
 */
export function recordOutcomeBlocks(queue: Queue, key: string, blocks: Readonly<Record<string, string>>): Queue {
  return Object.keys(blocks).length === 0 ? queue : replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, outcomeBlocks: blocks } : entry));
}

/**
 * Agent-org pushed a merge to a finished run's branch, moving it from `from` to `to`: each outcome head at `from` moves with it. That push is not a person's
 * answer, so it must not read as one (A11-153). An outcome head at another commit was already moved on by someone else, and stays. Nor is it the push of a round, whose record of heads moves too (HEY-694). PURE.
 * @param queue the queue holding the finished run
 * @param key the ticket key of the finished run
 * @param options the commit the branch was at before the merge, and the commit it is at after
 * @param options.from the commit the branch was at before the merge
 * @param options.to the commit the branch is at after the merge
 */
export function moveOutcomeHeads(queue: Queue, key: string, { from, to }: OutcomeHeadsMove): Queue {
  return replace(queue, key, (entry) => {
    const { outcomeHeads, roundScope } = entry;
    const scoped = roundScope === undefined ? entry : { ...entry, roundScope: movedScope(roundScope, { from, to }) };
    if (outcomeHeads === undefined) return scoped;
    return { ...scoped, outcomeHeads: Object.fromEntries(Object.entries(outcomeHeads).map(([url, head]) => [url, head === from ? to : head])) };
  });
}

/**
 * Record each open pull request's head now and whether it is approved there, by URL, as the watch read them (A11-153).
 * A verdict is logged only when a pull request's head or review differs from the last one logged, since the watch reads the same heads on every pass.
 * A stand-off whose pull request moved to another head, or was approved, ends with no person.
 * @param queue the queue holding the run
 * @param key the ticket key of the run
 * @param options the head and review state of each open pull request, and the time the heads were read
 * @param options.heads the head and review state of each open pull request, by URL
 * @param options.now the time the heads were read, when known
 */
export function recordPullHeads(queue: Queue, key: string, { heads, now }: PullHeadsAt): Queue {
  const recorded = replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, pullHeads: heads } : entry));
  if (find(queue, key)?.phase !== "finished") return recorded;
  let logged = recorded;
  for (const [url, { head, review }] of Object.entries(heads)) {
    const verdict = review === "approved" || review === "changes-requested" ? review : null;
    logged = verdict === null || isSameVerdict(lastVerdict(logged, key, url), head, verdict) ? logged : logEvent(logged, key, { at: now, body: { kind: "verdict", url, head, review: verdict } });
  }
  return settleStandoff(logged, key, now);
}

/**
 * The newest verdict logged for pull request `url` of ticket `key`, or undefined when none was.
 * @param queue the queue holding the run
 * @param key the ticket key of the run
 * @param url the address of the pull request
 */
const lastVerdict = (queue: Queue, key: string, url: string): VerdictEvent | undefined =>
  logOf(queue, key).findLast((event): event is VerdictEvent => event.kind === "verdict" && event.url === url);

const isSameVerdict = (last: VerdictEvent | undefined, head: string, review: string): boolean => last?.head === head && last.review === review;

/**
 * The board started a round for the pull requests' stale blocks at these heads (A11-352): it asks the worker once for each head. Kept across the rounds it starts. PURE.
 * @param queue the queue holding the run
 * @param key the ticket key of the run
 * @param asked the head each pull request was asked about, by URL
 */
export const recordBlockAsked = (queue: Queue, key: string, asked: Readonly<Record<string, string>>): Queue =>
  replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, blockAsked: { ...entry.blockAsked, ...asked } } : entry));

/**
 * The board's note on a finished run whose pull request has sat changes requested with no new push and no run (A11-213, {@link staleBlockNote}): it becomes the run's `handedBack`, which reads Needs you and which
 * Respond to review acts on, and a null note (a push, an approval, a round) clears a `handedBack` this wrote, recognised by its sentence form as a conflict's is. It never replaces another `handedBack`, and it
 * is written only over a run that waits on a review or a merge ({@link WAITS_ON_REVIEW}): one that reads Needs you for its own reason (a disputed review the worker handed back), one that failed or concluded, and one that is over keep their own words. PURE.
 * @param queue the queue holding the run
 * @param key the ticket key of the run
 * @param options the board's note, and the time of the pass when known
 * @param options.note the board's note, or null to clear the one it wrote
 * @param options.now the time of the pass, when known
 */
export const recordStaleBlock = (queue: Queue, key: string, { note, now }: NoteAt): Queue => recordHandedBackNote(queue, key, { note, isOwn: isStaleBlockNote, now });

/**
 * A board note written as a finished run's `handedBack` and recognised by its sentence form (`isOwn`): a null note clears a `handedBack` that is this note and no other, and a note is written only over a run that waits on a
 * review or a merge ({@link WAITS_ON_REVIEW}) and has no `handedBack` of another kind. Needs you is logged once, for the note that is new (A11-219). PURE.
 * @param queue the queue holding the run
 * @param key the ticket key of the run
 * @param options the board's note, whether a `handedBack` text is a note of this kind, and the time of the pass
 * @param options.note the board's note, or null to clear the one it wrote
 * @param options.isOwn whether a `handedBack` text is a note of this kind
 * @param options.now the time of the pass, when known
 */
export function recordHandedBackNote(queue: Queue, key: string, { note, isOwn, now }: HandedBackNoteAt): Queue {
  const noted = withNote({ queue, key, note, isOwn });
  return note !== null && find(noted, key)?.handedBack === note && find(queue, key)?.handedBack !== note ? logEvent(noted, key, { at: now, body: { kind: "needs-you", reason: shortReason(note) ?? note } }) : noted;
}

/**
 * The queue with the `note` written over the run, or cleared by `null`: see {@link recordHandedBackNote}. PURE.
 * @param input the queue holding the run, the ticket key of the run, the board's note or null, and whether a `handedBack` text is a note of this kind
 */
function withNote(input: NoteWrite): Queue {
  return replace(input.queue, input.key, (entry) => noteOnEntry(entry, input));
}

function noteOnEntry(entry: Entry, { note, isOwn }: NoteWrite): Entry {
  if (entry.phase !== "finished") return entry;
  if (note === null) {
    const rest = withoutKeys(entry, "handedBack");
    return isOwn(entry.handedBack) ? rest : entry;
  }
  const isOther = entry.handedBack !== undefined && !isOwn(entry.handedBack);
  const without = withoutKeys(entry, "handedBack");
  if (isOther || !WAITS_ON_REVIEW.has(workStatus(without))) return entry;
  return { ...entry, handedBack: note };
}
