// @ts-check
/**
 * module: a run with a pull request whose review the reviewer is looking at again (HEY-277, HEY-325) -- PURE
 *
 * ON HEY-265 THE BOARD STARTED A RE-REVIEW OF A BLOCK WHILE THE SAME BLOCK SAT IN A PERSON'S NEEDS-YOU LANE. The reviewer had the question, so the person owed nothing until it answered. The server works this out as it serves the queue
 * (`queue-view.ts`) and never stores it, so a restart cannot leave a run hidden behind a review that is no longer running.
 *
 * A RUN THAT AWAITS REVIEW SAYS SO TOO (HEY-325): its card read `changes requested` while the reviewer was already looking again, which reads as if nobody was.
 */
import { pullLabel } from "../pull-label.ts";
import { isSpeakingOfMerge } from "../pull-requests/pull-readiness.ts";
import { isCompletedEarly } from "../pull-requests/pull-settled.ts";
import { hasEdit } from "../pull-status-and-notes/run-actions.ts";
import { hasBoardNote, workStatus } from "../pull-status-and-notes/status-and-holds.ts";
import { openPulls, type ViewEntry } from "../view-types-and-filters.ts";
import { isRereviewLine, shortHead } from "./pull-review-state.ts";
import { isStaleBlockNote } from "./stale-block.ts";

/**
 * The pull requests of a finished run that the reviewer is looking at again, or none. For a run that awaits review, each open one with a live re-review (HEY-325), unless it is a draft awaiting its Approve. For a
 * Needs-you run, see {@link heldBlocks}. PURE.
 *
 * @param entry the run, as the queue holds it
 * @param reviews the review line of each open pull request, by its address (`pullReviews`)
 */
export function rereviewedBlocks(entry: ViewEntry, reviews: Readonly<Record<string, string>>): readonly string[] {
  if (entry.phase !== "finished") return [];
  const status = workStatus(entry);
  if (status === "needs-you") return heldBlocks(entry, reviews);
  if (status !== "awaiting-review" || !isSpeakingOfMerge(entry)) return [];
  return openPulls(entry).map(({ url }) => url).filter((url) => isRereviewLine(reviews[url]));
}

/** The pull requests of the Needs-you run `entry` whose block is being re-reviewed, going by the review lines `reviews`, or none when the run stays a person's: every one it is blocked on has a live re-review, and it stopped on that block. PURE. */
function heldBlocks(entry: ViewEntry, reviews: Readonly<Record<string, string>>): readonly string[] {
  if (isAskingBesidesReview(entry)) return [];
  const blocked = blockedPulls(entry);
  return blocked.every((url) => isRereviewLine(reviews[url])) && isStoppedOnBlock(entry, blocked) ? blocked : [];
}

/** Whether the run `entry` needs a person for something no review can answer: a ticket completed early, a note of the board's, a proposed edit to the ticket, or a question under another item of the escalation list. PURE. */
const isAskingBesidesReview = (entry: ViewEntry): boolean => [isCompletedEarly, hasBoardNote, hasEdit, isAskingAnotherItem].some((asks) => asks(entry));

/** Whether a run that ended with `outcome` asks a person about something other than a review: an item of the escalation list that is not `contradicts`, or an outcome file nobody could read. PURE. */
function isAskingAnotherItem({ outcome }: ViewEntry): boolean {
  if (outcome?.kind !== "needs-human") return false;
  const { escalation = "contradicts", unreadable } = outcome;
  return unreadable === true || escalation !== "contradicts";
}

/** The open pull requests of `entry` a review blocks: as the watch last read each, or, for one it has not read, as the run ended. PURE. */
const blockedPulls = (entry: ViewEntry): readonly string[] => openPulls(entry).map(({ url }) => url).filter((url) => {
  const review = entry.pullHeads?.[url]?.review;
  return review === undefined ? entry.outcomeBlocks?.[url] !== undefined : review === "changes-requested";
});

/** Whether a run stopped on its `blocked` pull requests: the board handed it back for a stale block (`handedBack`), or its `outcome` is `needs-human` and `outcomeBlocks` holds each of them. PURE. */
const isStoppedOnBlock = ({ outcome, handedBack, outcomeBlocks }: ViewEntry, blocked: readonly string[]): boolean =>
  (handedBack === undefined ? outcome?.kind === "needs-human" && blocked.every((url) => outcomeBlocks?.[url] !== undefined) : isStaleBlockNote(handedBack));

/** What the card of a Needs-you run `entry` says it waits on while its block is being re-reviewed, or null for any other run: a run that awaits review says it beside its checks (`mergeWaitLine`), which this line would hide. PURE. */
export function rereviewingLine(entry: ViewEntry): string | null {
  if (entry.rereviewing === undefined || workStatus(entry) !== "needs-you") return null;
  const pulls = entry.rereviewing.map((url) => {
    const head = entry.pullHeads?.[url]?.head ?? entry.outcomeBlocks?.[url];
    return head === undefined ? pullLabel(url) : `${pullLabel(url)} at \`${shortHead(head)}\``;
  });
  return `The reviewer is looking again at ${pulls.join(", ")}`;
}
