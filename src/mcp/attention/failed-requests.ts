// @ts-check
/**
 * The `request-failed` items of `needs_attention` (HEY-285): one for each new-ticket request that failed and that nothing asks again.
 *
 * A FAILED REQUEST WAS LOST WITHOUT A WORD. On 2026-12-22 every new-ticket run failed for four hours, each with its one retry, and `needs_attention` listed none: a writer run is on the queue read's `writers`, not its `entries`, and only `entries` were read.
 */
import { STOPPED_ON_THE_BOARD } from "../../ticket-mode/queue.ts";
import { retryIdOf } from "../../ticket-mode/failed-retry.ts";
import { CREATED_FILE } from "../../ticket-mode/writer.ts";
import type { AttentionItem } from "../needs-attention.ts";
import type { QueueRead } from "../board-reads.ts";

/** The most characters of a request's text an item quotes. */
export const QUOTED_REQUEST_CHARS = 500;

type ListedRun = NonNullable<QueueRead["writers"]>[number];
type FailedRun = ListedRun & Readonly<{ failure: string }>;

/**
 * Whether `run`, one of `runs`, is a request that failed for good: a finished `quick` run with a failure that no person stopped, with no `team` (the dependency sweep asks again itself), and that the board did not queue again. The first
 * failure of a pair is left to its retry, so one request is one item. `retried` outlives the retry, so a retry that filed the tickets and was then dismissed does not bring the first failure back. PURE.
 */
const failedForGood = (run: ListedRun, runs: readonly ListedRun[]): run is FailedRun =>
  run.phase === "finished" && run.mode === "quick" && run.failure !== undefined && !run.failure.startsWith(STOPPED_ON_THE_BOARD) && run.team === undefined
  && run.retried !== true && !runs.some(({ id }) => id === retryIdOf(run.id));

/**
 * One `request-failed` item for each new-ticket request of `queue` that failed for good, until it is dismissed. A board too old to serve its `writers` gives none. PURE.
 * @param queue the queue read, with the board's new-ticket runs
 */
export function failedRequestItems(queue: Pick<QueueRead, "writers">): AttentionItem[] {
  const runs = queue.writers ?? [];
  return runs.filter((run): run is FailedRun => failedForGood(run, runs))
    .map((run) => ({ kind: "request-failed", key: null, target: run.id, since: run.finishedAt ?? null, reason: reasonFor(run), act: actFor(run, runs) }));
}

/** Why `run` is listed: its failure on one line, any ticket it did file, and the request's text. PURE. */
function reasonFor(run: FailedRun): string {
  const filed = run.tickets.length === 0 ? "" : `. It did file ${run.tickets.map(({ key }) => key).join(", ")}`;
  return `new-ticket request ${run.id} failed and nothing asks again: ${run.failure.replace(/\s+/g, " ")}${filed}. Request: ${quoted(run)}`;
}

/** The text of `run`'s request as its item quotes it, cut to {@link QUOTED_REQUEST_CHARS} with a note of where the rest is. PURE. */
const quoted = (run: ListedRun): string =>
  (run.request.length <= QUOTED_REQUEST_CHARS ? run.request
    : `${run.request.slice(0, QUOTED_REQUEST_CHARS)}… (the first ${QUOTED_REQUEST_CHARS} of ${run.request.length} characters; the board keeps the whole text on request ${run.id} until it is dismissed)`);

/** How `run`, one of `runs`, is asked again. A run that filed a ticket, or whose record of them cannot be read, is checked first, since asking again could file it twice. The first run of a pair is dismissed with its retry: left on the board without it, a run from before `retried` was recorded would be listed again. PURE. */
function actFor(run: FailedRun, runs: readonly ListedRun[]): string {
  const ids = [run.id, ...runs.filter(({ id }) => id === run.retryOf?.id).map(({ id }) => id)];
  const check = run.tickets.length > 0 || run.failure.includes(CREATED_FILE) ? "check which tickets it already filed first; then " : "";
  const queue = run.queueAfter === undefined ? "" : "; it asked for its tickets to be queued, which write_tickets does not do, so queue them yourself";
  return `${check}write_tickets(request: "<the same text>", confirm: true) to ask again, then dismiss ${ids.join(" and ")} on the board${queue}`;
}
