// @ts-check
/**
 * This route is read only, and the ticket hook refuses it to every run (`BOARD_HOST_ROUTE_REFUSAL`), as it does every route in `mcp-routes.ts`.
 */
import { LogReadFailureError, readBoardLog } from "./board-log.ts";
import type { BoardLogAsk } from "./board-log.types.ts";
import { isLogKind, LOG_KINDS } from "./board-log-kinds.ts";
import type { BoardLogRouteDependencies, LogAsk, LogAskRefusal, RouteAnswer, RouteRequest } from "./board-log-route.types.ts";

/** The furthest back one read may start: 7 days. */
export const MAX_BACK_MS = 7 * 86_400_000;

const refuse = (status: number, error: string): RouteAnswer => [status, { error }];

/**
 * `GET /api/board-log`: the board's own log lines after `since`, of `kind` when named, newest last. Undefined for any other request.
 * A log that cannot be read is a 502 that names the command, never an empty log.
 * @param dependencies the board's clock and the log reader
 * @param request the request's method, path, body and query
 * @param request.method the request's method, which must be `GET`
 * @param request.path the request's path, which must be `/api/board-log`
 * @param request.body the request's body, which this route does not read
 * @param request.query the request's query, with `since` and `kind`
 */
export async function boardLogRoute(dependencies: BoardLogRouteDependencies, request: RouteRequest): Promise<RouteAnswer | undefined> {
  const { method, path, query } = request;
  if (method !== "GET" || path !== "/api/board-log") return undefined;
  const named = logAskOf(query, dependencies.now());
  if ("error" in named) return refuse(400, named.error);
  return readLogAnswer(dependencies, named.ask);
}

async function readLogAnswer(dependencies: BoardLogRouteDependencies, ask: BoardLogAsk): Promise<RouteAnswer> {
  try {
    return [200, await (dependencies.boardLog ?? readBoardLog)(ask)];
  } catch (error) {
    if (error instanceof LogReadFailureError) return refuse(502, `the board's log could not be read: ${error.message}`);
    throw error;
  }
}

/**
 * The ask `query` names at `now`, or why it names none. PURE.
 * A `since` that is not a time, or more than 7 days back, and a kind that is not one of `LOG_KINDS`, are refused with a 400, so one call never reads the whole journal.
 * @param query the request's query, with `since` and `kind`
 * @param now the board's clock, in milliseconds
 */
export function logAskOf(query: URLSearchParams, now: number): LogAsk | LogAskRefusal {
  const since = query.get("since");
  const kind = query.get("kind");
  const sinceMs = since === null || since.trim() === "" ? NaN : Number(since);
  if (!Number.isFinite(sinceMs)) return { error: "since must be a time in milliseconds since the epoch" };
  if (sinceMs < now - MAX_BACK_MS) return { error: "since may be at most 7 days back: read a later window" };
  if (kind !== null && !isLogKind(kind)) return { error: `kind must be one of ${LOG_KINDS.join(", ")}, not ${JSON.stringify(kind.slice(0, 40))}` };
  return { ask: kind === null ? { sinceMs } : { sinceMs, kind } };
}
