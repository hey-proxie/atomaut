// @ts-check
/**
 * The `request-failed` items of `needs_attention` (HEY-285): one for each cause of the new-ticket requests that failed and that nothing asks again.
 *
 * A FAILED REQUEST WAS LOST WITHOUT A WORD. On 2026-12-22 every new-ticket run failed for four hours, each with its one retry, and `needs_attention` listed none: a writer run is on the queue read's `writers`, not its `entries`, and only `entries` were read.
 */
import type { AttentionItem } from "../needs-attention.types.ts";
import type { QueueRead } from "../board/board-reads.types.ts";
import type { ListedRun, FailedRun } from "./failed-requests.types.ts";
import { isFailedForGood } from "../../ticket-mode/outside-calls/failed-retry.ts";

/** The most characters of a request's text an item quotes, when it is the only request of its cause. */
export const QUOTED_REQUEST_CHARS = 500;

/** The most characters of each request's text in an item that lists several. */
const LISTED_REQUEST_CHARS = 80;

/**
 * What two failures share when they have one cause: the failure's words with what differs between requests taken out, such as ids, ticket keys, numbers and quoted names. Failures a run wrote in its own words, which say one
 * thing differently, stay apart. PURE.
 * @param failure a run's failure
 */
export const causeOf = (failure: string): string => failure.toLowerCase()
  .replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}|\bw[a-z0-9]{6,}(?:-retry|-\d+)*\b|\b[a-z][a-z0-9]*-\d+\b|"[^"]*"|\d+/g, "#").replaceAll(/\s+/g, " ").trim();

/**
 * One `request-failed` item for each cause among the new-ticket requests of `queue` that failed for good, until each is dismissed. A board too old to serve its `writers` gives none. PURE.
 * @param queue the queue read, with the board's new-ticket runs
 */
export function failedRequestItems(queue: Pick<QueueRead, "writers">): AttentionItem[] {
  const runs = queue.writers ?? [];
  const causes = new Map<string, FailedRun[]>();
  const failedRuns = runs.filter((each): each is FailedRun => isFailedForGood(each, runs));
  for (const run of failedRuns) {
    const cause = causeOf(run.failure);
    causes.set(cause, [...(causes.get(cause) ?? []), run]);
  }
  return causes.values().map((failed) => itemOf(failed, runs)).toArray();
}

/** The item of the requests `failed`, which share a cause, among `runs`. PURE. */
function itemOf(failed: readonly FailedRun[], runs: readonly ListedRun[]): AttentionItem {
  const [first] = failed;
  const since = failed.map(({ finishedAt }) => finishedAt).filter((at): at is number => at !== undefined);
  return { kind: "request-failed", key: null, target: first.id, since: since.length === 0 ? null : Math.min(...since), reason: failed.length === 1 ? reasonFor(first) : reasonForAll(failed), act: actFor(failed, runs) };
}

/**
 * Why one request is listed: its failure on one line, any ticket it did file, and the request's text. PURE.
 * @param run the failed request
 */
function reasonFor(run: FailedRun): string {
  return `new-ticket request ${run.id} failed and nothing asks again: ${oneLined(run.failure)}${filedBy(run)}. Request: ${quoted(run)}`;
}

/**
 * Why several are listed as one: how many, their failure, and each with the start of its text and any ticket it filed. PURE.
 * @param failed the failed requests of one cause
 */
function reasonForAll(failed: readonly FailedRun[]): string {
  const each = failed.map((run) => `${run.id} (${oneLined(run.request).slice(0, LISTED_REQUEST_CHARS)}${filedBy(run)})`);
  return `${failed.length} new-ticket requests failed with one cause and nothing asks again: ${oneLined(failed[0].failure)}. Requests: ${each.join("; ")}`;
}

const oneLined = (text: string): string => text.replaceAll(/\s+/g, " ");

const filedBy = (run: ListedRun): string => (run.tickets.length === 0 ? "" : `. It did file ${run.tickets.map(({ key }) => key).join(", ")}`);

/** The text of `run`'s request as its item quotes it, cut to {@link QUOTED_REQUEST_CHARS} with a note of where the rest is. PURE. */
const quoted = (run: ListedRun): string =>
  (run.request.length <= QUOTED_REQUEST_CHARS ? run.request
    : `${run.request.slice(0, QUOTED_REQUEST_CHARS)}… (the first ${QUOTED_REQUEST_CHARS} of ${run.request.length} characters; board_status(request: "${run.id}") gives the whole text)`);

/**
 * How the requests `failed` are asked again, and dismissed once nothing is missing. The tracker is checked first whatever a record holds: a ticket filed before the run failed would be filed twice. A request that filed nothing is
 * asked again whole, outside the daily cap; one that filed some is asked for what is missing. The first run of a pair is dismissed with its retry: left on the board without it, a run from before `retried` was recorded would
 * be listed again. PURE.
 * @param failed the requests of the item
 * @param runs the board's new-ticket runs
 */
function actFor(failed: readonly FailedRun[], runs: readonly ListedRun[]): string {
  const ids = failed.flatMap((run) => [run.id, ...runs.filter(({ id }) => id === run.retryOf?.id).map(({ id }) => id)]);
  const isWhole = failed.some((run) => run.tickets.length === 0 && run.capFree !== true);
  const isPartly = failed.some((run) => run.tickets.length > 0 || run.capFree === true);
  const steps = [
    "search_tickets first for what was filed already",
    ...(isWhole ? ["for a request that filed nothing and is still wanted, write_tickets(retry_of: \"<id>\", confirm: true), which the daily cap does not count"] : []),
    ...(isPartly ? ["for one that filed tickets or was asked again this way before, write_tickets(request: \"<only what is missing, from board_status(request: <id>)>\", confirm: true)"] : []),
    `once nothing is missing or it is queued, dismiss(requests: [${ids.map((id) => `"${id}"`).join(", ")}], confirm: true)`,
  ];
  return steps.join("; ");
}
