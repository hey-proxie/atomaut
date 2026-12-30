/** The runs a `board_status` detail lists: which finished ones are asked for, and which are dropped first when it is too large. */
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { QueueRead } from "../board/board-reads.types.ts";
import { FINISHED_PAGE } from "../cap.ts";
import { isDetailWanted, optionalFlag, optionalPositive } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { FinishedAsk, QueueDetail } from "./board-status-runs.types.ts";

const isFinished = (entry: ViewEntry): boolean => entry.phase === "finished";

/**
 * Two times in ascending order, an unknown time first; never NaN. PURE.
 * @param one the first time, or undefined
 * @param two the second time, or undefined
 */
const ascending = (one: number | undefined = -Infinity, two: number | undefined = -Infinity): number => Math.sign(one - two) || 0;

/**
 * Newest finished first; a run with no finish time last. PURE.
 * @param first the first run
 * @param second the second run
 */
const newestFinishedFirst = (first: ViewEntry, second: ViewEntry): number => ascending(second.finishedAt, first.finishedAt);

/**
 * Which runs a too-large detail drops first: finished, then queued, then the runs that are starting or running. PURE.
 * @param entry the run
 */
const dropRank = (entry: ViewEntry): number => (isFinished(entry) ? 0 : (entry.phase === "queued" ? 1 : 2));

/**
 * The order a too-large `board_status` detail drops its runs in: finished runs, oldest finished first; then queued runs, oldest queued first; live runs last. PURE.
 * @param first the first run
 * @param second the second run
 */
export function dropFirst(first: unknown, second: unknown): number {
  const [one, two] = [first as ViewEntry, second as ViewEntry];
  const rank = dropRank(one) - dropRank(two);
  if (rank !== 0) return rank;
  return isFinished(one) ? ascending(one.finishedAt, two.finishedAt) : ascending(one.queuedAt ?? one.startedAt, two.queuedAt ?? two.startedAt);
}

/**
 * The finished-run arguments of `board_status`. THROWS a sentence naming the argument when one is given without what it needs. PURE.
 * @param commandArguments the tool's arguments
 */
export function finishedAsk(commandArguments: Arguments): FinishedAsk {
  const isFinishedAsked = optionalFlag(commandArguments, "finished") === true;
  const page = optionalPositive(commandArguments, "page");
  const isDetailConflict = !isDetailWanted(commandArguments) && (isFinishedAsked || page !== undefined);
  if (isDetailConflict) throw new Error(`${isFinishedAsked ? "finished" : "page"} needs detail: true: the short answer lists no finished runs`);
  if (page !== undefined && !isFinishedAsked) throw new Error("page needs finished: true: it pages the finished runs");
  return { finished: isFinishedAsked, page: page ?? 1 };
}

/**
 * The queue as `board_status`'s detail lists it: the unfinished runs, then the page of finished runs asked for, and what `finishedRuns` says of them. PURE.
 * @param queue the queue as the board holds it
 * @param finished the finished-run ask: whether the finished runs are listed, and the `page` of them
 * @param finished.finished whether the finished runs are listed
 * @param finished.page the page of finished runs listed
 */
export function queueDetail(queue: QueueRead, { finished, page }: FinishedAsk): QueueDetail {
  const done = queue.entries.filter(isFinished).toSorted(newestFinishedFirst);
  const unfinished = queue.entries.filter((entry) => !isFinished(entry));
  if (!finished) return { queue: { ...queue, entries: unfinished }, finishedRuns: { total: done.length, shown: 0, get: "board_status with detail: true, finished: true and page: 1; needs_attention lists the finished runs that need acting on" } };
  const shown = done.slice((page - 1) * FINISHED_PAGE, page * FINISHED_PAGE);
  return { queue: { ...queue, entries: [...unfinished, ...shown] }, finishedRuns: { total: done.length, page, pages: Math.ceil(done.length / FINISHED_PAGE), perPage: FINISHED_PAGE } };
}
