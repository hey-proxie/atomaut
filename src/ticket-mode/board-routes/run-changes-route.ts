// @ts-check
/**
 * `GET /api/run-changes?since=<epoch ms>`: what happened to every run after `since`, and when each live run last did something. Read only, for the MCP's `check_in`.
 * The ticket hook refuses it to every run (`BOARD_HOST_ROUTE_REFUSAL`), as it does every route in `mcp-routes.ts`.
 * @module
 */
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent, RunEventKind } from "../queue/run-log.ts";
import { type LastEvent, runLastEvent } from "../stalls/detect.ts";
import { paperworkHoldsNow } from "../paperwork/held-now.ts";
import type { PaperworkHold } from "../paperwork/held-now.types.ts";
import { countSendBacks, loadSendBacks } from "../paperwork/send-backs.ts";
import type { SendBackCounts } from "../paperwork/send-backs.types.ts";

/** What the route reads through: the board's clock, and its queue (absent on a board that serves none). */
export type RunChangesDeps = Readonly<{ now: () => number; queue?: () => Queue; stateDir?: string }>;

/** One event of a run's log, with the key of the run's ticket. */
export type RunChange = RunEvent & Readonly<{ key: string }>;

/** What the route answers: the changes, oldest first, and by ticket key the newest thing each starting or running run did. */
export type RunChangesRead = Readonly<{
  changes: readonly RunChange[]; latest: Readonly<Record<string, LastEvent>>;
  /** The send-backs by kind and the heads held back since `since` (HEY-375), null when their record cannot be read, absent on a board that keeps none. */
  sendBacks?: SendBackCounts | null;
  /** The pull requests held for paperwork now (HEY-393), whatever `since` is; null when their record cannot be read, absent on a board that keeps none. */
  paperworkHolds?: readonly PaperworkHold[] | null;
}>;

/** The kinds of event that are news at a check-in: a run started or ended, a pull request merged, a run handed to a person. */
const NEWS: ReadonlySet<RunEventKind> = new Set<RunEventKind>(["started", "finished", "merged", "needs-you"]);

/** The most changes one read answers: the newest. */
export const CHANGES_MAX = 200;

/** The request as the route is asked it. */
type Request = Readonly<{ method: string; path: string; query: URLSearchParams }>;

/**
 * The route's answer, or undefined for any other request and on a board that serves no queue.
 * @param deps the board's clock and queue
 * @param request the method, path and query asked with
 * @param request.method the request's method, which must be `GET`
 * @param request.path the request's path, which must be `/api/run-changes`
 * @param request.query the request's query, with `since`
 */
export function runChangesRoute(deps: RunChangesDeps, { method, path, query }: Request): [number, unknown] | undefined {
  if (method !== "GET" || path !== "/api/run-changes" || deps.queue === undefined) return undefined;
  const since = Number(query.get("since") ?? Number.NaN);
  if (!Number.isFinite(since)) return [400, { error: "since must be a time in milliseconds since the epoch" }];
  const queue = deps.queue();
  const read: RunChangesRead = { changes: changesAfter(queue, since), latest: latestOf(queue, deps.now()), ...stateReadsOf(deps.stateDir, since) };
  return [200, read];
}

/** The `sendBacks` since `since` and the `paperworkHolds` of the answer, for a board with a `stateDir`. */
const stateReadsOf = (stateDir: string | undefined, since: number): Pick<RunChangesRead, "sendBacks" | "paperworkHolds"> =>
  (stateDir === undefined ? {} : { sendBacks: countedSendBacks(stateDir, since), paperworkHolds: paperworkHoldsNow(stateDir) });

/** The counts since `since` of the record under `stateDir`, or null when it cannot be read. */
function countedSendBacks(stateDir: string, since: number): SendBackCounts | null {
  try {
    return countSendBacks(loadSendBacks(stateDir), since);
  } catch {
    return null;
  }
}

/**
 * The news of every run log of `queue` after `since`, oldest first, the newest {@link CHANGES_MAX} of them. PURE.
 * @param queue the queue whose run logs are read
 * @param since the time, in ms, the changes come after
 */
function changesAfter(queue: Queue, since: number): RunChange[] {
  const news = Object.entries(queue.runLog ?? {}).flatMap(([key, log]) =>
    log.filter(({ at, kind }) => at > since && NEWS.has(kind)).map((event): RunChange => ({ ...event, key })));
  return news.sort((one, two) => one.at - two.at).slice(-CHANGES_MAX);
}

/**
 * By ticket key, the newest thing each starting or running run of `queue` did, as the stall check reads it. PURE.
 * @param queue the queue the runs are on
 * @param now the current time, in ms
 */
function latestOf(queue: Queue, now: number): Record<string, LastEvent> {
  const reads = { queue, pulls: new Map(), now, timeouts: { run: 0, pull: 0 } };
  const live = queue.entries.filter(({ phase }) => phase === "starting" || phase === "running");
  return Object.fromEntries(live.flatMap((entry) => {
    const last = runLastEvent(entry, reads);
    return last === null ? [] : [[entry.ticket.key, last]];
  }));
}
