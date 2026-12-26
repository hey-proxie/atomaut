// @ts-check
/**
 * `GET /api/run-changes?since=<epoch ms>`: what happened to every run after `since`, and when each live run last did something. Read only, for the MCP's `check_in`.
 * The ticket hook refuses it to every run (`BOARD_HOST_ROUTE_REFUSAL`), as it does every route in `mcp-routes.ts`.
 * @module
 */
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunChange, RunChangesDependencies, RunChangesRead, RunChangesRequest } from "./run-changes-route.types.ts";
import { runLastEvent } from "../stalls/detect.ts";
import { paperworkHoldsNow } from "../paperwork/held-now.ts";
import { countSendBacks, loadSendBacks } from "../paperwork/send-backs.ts";
import type { SendBackCounts } from "../paperwork/send-backs.types.ts";
import type { RunEventKind } from "../queue/run-log.types.ts";
import type { LastEvent } from "../stalls/detect.types.ts";

/** The kinds of event that are news at a check-in: a run started or ended, a pull request merged, a run handed to a person. */
const NEWS: ReadonlySet<RunEventKind> = new Set<RunEventKind>(["started", "finished", "merged", "needs-you"]);

/** The most changes one read answers: the newest. */
export const CHANGES_MAX = 200;

/**
 * The route's answer, or undefined for any other request and on a board that serves no queue.
 * @param dependencies the board's clock and queue
 * @param request the method, path and query asked with
 * @param request.method the request's method, which must be `GET`
 * @param request.path the request's path, which must be `/api/run-changes`
 * @param request.query the request's query, with `since`
 */
export function runChangesRoute(dependencies: RunChangesDependencies, { method, path, query }: RunChangesRequest): [number, unknown] | undefined {
  if (method !== "GET" || path !== "/api/run-changes" || dependencies.queue === undefined) return undefined;
  const since = Number(query.get("since") ?? NaN);
  if (!Number.isFinite(since)) return [400, { error: "since must be a time in milliseconds since the epoch" }];
  const queue = dependencies.queue();
  const read: RunChangesRead = { changes: changesAfter(queue, since), latest: latestOf(queue, dependencies), ...stateReadsOf(dependencies.stateDir, since) };
  return [200, read];
}

/** The `sendBacks` since `since` and the `paperworkHolds` of the answer, for a board with a `stateDirectory`. */
const stateReadsOf = (stateDirectory: string | undefined, since: number): Pick<RunChangesRead, "sendBacks" | "paperworkHolds"> =>
  (stateDirectory === undefined ? {} : { sendBacks: countedSendBacks(stateDirectory, since), paperworkHolds: paperworkHoldsNow(stateDirectory) });

/** The counts since `since` of the record under `stateDirectory`, or null when it cannot be read. */
function countedSendBacks(stateDirectory: string, since: number): SendBackCounts | null {
  try {
    return countSendBacks(loadSendBacks(stateDirectory), since);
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
  return news.toSorted((one, two) => one.at - two.at).slice(-CHANGES_MAX);
}

/**
 * By ticket key, the newest thing each starting or running run of `queue` did, as the stall check reads it, with each running run's transcript times where the board's pool reads them (HEY-427).
 * @param queue the queue the runs are on
 * @param dependencies the board's clock and transcript read
 * @param dependencies.now the board's clock
 * @param dependencies.transcriptAt when a run's transcripts last grew
 */
function latestOf(queue: Queue, { now, transcriptAt }: RunChangesDependencies): Record<string, LastEvent> {
  const reads = { queue, pulls: new Map(), now: now(), timeouts: { run: 0, pull: 0 }, ...(transcriptAt === undefined ? {} : { transcriptAt }) };
  const live = queue.entries.filter(({ phase }) => phase === "starting" || phase === "running");
  return Object.fromEntries(live.flatMap((entry) => {
    const last = runLastEvent(entry, reads);
    return last === null ? [] : [[entry.ticket.key, last]];
  }));
}
