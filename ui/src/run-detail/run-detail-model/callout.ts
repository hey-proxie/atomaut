import { pullLabel } from "../../../../src/ticket-mode/board-view/pull-label.ts";
import { workingNote } from "../../../../src/ticket-mode/board-view/pull-status-and-notes/run-notes.ts";
import { shownStatus } from "../../../../src/ticket-mode/board-view/pull-status-and-notes/shown-status.ts";
import { waitNote } from "../../../../src/ticket-mode/board-view/pull-status-and-notes/waits-text.ts";
import { promptNote, reasonOf } from "../../../../src/ticket-mode/board-view/run-reason.ts";
import { clockOf } from "../../../../src/ticket-mode/board-view/run-view/update-banner.ts";
import { openPulls, pullsOf } from "../../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import { cycleNote } from "../../../../src/ticket-mode/board-view/waits/wait-cycles.ts";
import { reviewLinesOf } from "../../../../src/ticket-mode/queue-view/board-view.ts";
import type { QueueView } from "../../api/types.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import { labelOf } from "../../runs/runs-model.ts";
import type { RunBoard } from "../run-detail-model.types.ts";
import { isWaitingOnRunning } from "./board.ts";
import type { Callout } from "./callout.types.ts";

/** The title of each board's callout, and the words the Needs and Handed back boards add beneath it. */
const CALLOUT_TITLE: Readonly<Record<RunBoard, string>> = {
  running: "Working", needs: "Needs you", handback: "Needs you", ready: "Approved. Waiting for you to merge.", publishing: "Publishing", published: "Published", done: "Completed", failed: "Failed", cancelled: "Cancelled",
  queued: "Queued", blocked: "Blocked", awaiting: "Draft pull request. Waiting for you to approve.",
};

const HELP: Readonly<Partial<Record<RunBoard, string>>> = {
  needs: "The agent is waiting on a dialog in its session. Talk to it opens that session in herdr.",
  handback: "Talk to it opens this run's own session in herdr, with everything it knew.",
};

const isPresent = (text: string | null): text is string => typeof text === "string" && text !== "";

/**
 * The review line of each open pull request the pool has read, `a11ign/lab #150: approved at 1f6009d`, as the Ready board's body says it.
 * @param entry the run whose pull requests are read
 * @param queue the queue the shell read, for its pulls
 */
const reviewText = (entry: RunEntry, queue: QueueView): string | null => {
  const lines = reviewLinesOf(entry, queue.pulls ?? {});
  return lines.length === 0 ? null : lines.join("; ");
};

/**
 * The run's pull requests as the boards name them, `a11ign/lab #150`, its open ones else all of them, joined with ", "; empty when it has none.
 * @param entry the run whose pull requests are named
 */
const pullNames = (entry: RunEntry): string => (openPulls(entry).length > 0 ? openPulls(entry) : pullsOf(entry)).map(({ url }) => pullLabel(url)).join(", ");

/**
 * What the Publishing board says: the publish run is posting these pull requests, and merges none.
 * @param entry the run being published
 */
const publishingBody = (entry: RunEntry): string => `A publish run is posting ${pullNames(entry) || "this run's pull requests"}. Nothing is merged: a person still merges.`;

/**
 * The title of a board's callout for a run: the board's, except that a run Waiting on the running board says Waiting, since nothing is at work in it (A11-272). The Awaiting board's title is for a draft that waits for its Approve, so only a `draft-pr` run that is not being re-reviewed takes it: any other run there says its shown status, Awaiting review (HEY-277, HEY-377) or Approved, not merging (A11-291).
 * @param entry the run whose callout is drawn
 * @param queue the queue the shell read, for its publish run and its entries
 * @param board the run's board
 */
const titleOf = (entry: RunEntry, queue: QueueView, board: RunBoard): string => {
  if (isWaitingOnRunning(entry, queue, board)) return labelOf("waiting");
  if (board !== "awaiting") return CALLOUT_TITLE[board];
  if (entry.rereviewing !== undefined) return labelOf("awaiting-review");
  return entry.outcome?.kind === "draft-pr" ? CALLOUT_TITLE[board] : labelOf(shownStatus(entry, queue.publish, queue.entries));
};

/**
 * The callout of a run: the board's title, the backend's own words, the wait cycle it is in when it is in one, a safety prompt a running agent was refused, and the question the worker asked when it kept one. A string the backend has none of is not drawn. PURE.
 * @param entry the run whose callout is drawn
 * @param queue the queue the shell read, for its publish run and its entries
 * @param board the run's board
 */
export function calloutOf(entry: RunEntry, queue: QueueView, board: RunBoard): Callout {
  const declined = board === "running" ? promptNote(entry) : null;
  const paragraphs = [...new Set([bodyOf(entry, queue, board), declined, cycleNote(entry, queue.entries), reasonOf(entry).question].filter(isPresent))];
  return { title: titleOf(entry, queue, board), paragraphs, help: HELP[board] ?? null };
}

/**
 * The first paragraph of the callout, which is the backend's string for the board: null draws none.
 * @param entry the run whose callout is drawn
 * @param queue the queue the shell read, for its publish run and its entries
 * @param board the run's board
 */
function bodyOf(entry: RunEntry, queue: QueueView, board: RunBoard): string | null {
  const { line } = reasonOf(entry);
  if (board === "queued" || board === "blocked") return waitNote(entry, queue.entries) ?? line;
  switch (board) {
    case "running": { return workingNote(entry)?.text ?? line; }
    case "needs": { return promptNote(entry) ?? line; }
    case "ready": { return line ?? reviewText(entry, queue); }
    case "publishing": { return publishingBody(entry); }
    case "published": { return publishedBody(entry); }
    default: { return line; }
  }
}

/**
 * What the Published board says: what was posted and, when the backend recorded it, when. The channel is not named: the backend holds none.
 * @param entry the run that was published
 */
function publishedBody(entry: RunEntry): string {
  const at = entry.published?.at;
  return `Posted ${pullNames(entry) || "this run's pull requests"}${at === undefined ? "" : ` at ${clockOf(at)}`}. Nothing was merged: a person still merges.`;
}
