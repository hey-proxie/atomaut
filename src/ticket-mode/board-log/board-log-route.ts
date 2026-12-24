// @ts-check
/**
 * This route is read only, and the ticket hook refuses it to every run (`BOARD_HOST_ROUTE_REFUSAL`), as it does every route in `mcp-routes.ts`.
 */
import { isLogKind, LOG_KINDS } from "./board-log-kinds.ts";
import { type BoardLogAsk, type BoardLogRead, LogReadFailure, readBoardLog } from "./board-log.ts";

/** What the route reads through: the board's clock, and the log reader (the real one when absent). */
export type BoardLogRouteDeps = Readonly<{ now: () => number; boardLog?: (ask: BoardLogAsk) => Promise<BoardLogRead> }>;

/** The furthest back one read may start: 7 days. */
export const MAX_BACK_MS = 7 * 86_400_000;

type Answer = [number, unknown];

const refuse = (status: number, error: string): Answer => [status, { error }];

/**
 * `GET /api/board-log`: the board's own log lines after `since`, of `kind` when named, newest last. Undefined for any other request.
 * A log that cannot be read is a 502 that names the command, never an empty log.
 * @param deps the board's clock and the log reader
 * @param request the request's method, path, body and query
 * @param request.method the request's method, which must be `GET`
 * @param request.path the request's path, which must be `/api/board-log`
 * @param request.body the request's body, which this route does not read
 * @param request.query the request's query, with `since` and `kind`
 */
export async function boardLogRoute(deps: BoardLogRouteDeps, request: { method: string; path: string; body: unknown; query: URLSearchParams }): Promise<Answer | undefined> {
  const { method, path, query } = request;
  if (method !== "GET" || path !== "/api/board-log") return undefined;
  const named = logAskOf(query, deps.now());
  if ("error" in named) return refuse(400, named.error);
  return readLogAnswer(deps, named.ask);
}

async function readLogAnswer(deps: BoardLogRouteDeps, ask: BoardLogAsk): Promise<Answer> {
  try {
    return [200, await (deps.boardLog ?? readBoardLog)(ask)];
  } catch (err) {
    if (err instanceof LogReadFailure) return refuse(502, `the board's log could not be read: ${err.message}`);
    throw err;
  }
}

/**
 * The ask `query` names at `now`, or why it names none. PURE.
 * A `since` that is not a time, or more than 7 days back, and a kind that is not one of `LOG_KINDS`, are refused with a 400, so one call never reads the whole journal.
 * @param query the request's query, with `since` and `kind`
 * @param now the board's clock, in milliseconds
 */
export function logAskOf(query: URLSearchParams, now: number): Readonly<{ ask: BoardLogAsk }> | Readonly<{ error: string }> {
  const since = query.get("since");
  const kind = query.get("kind");
  const sinceMs = since === null || since.trim() === "" ? Number.NaN : Number(since);
  if (!Number.isFinite(sinceMs)) return { error: "since must be a time in milliseconds since the epoch" };
  if (sinceMs < now - MAX_BACK_MS) return { error: "since may be at most 7 days back: read a later window" };
  if (kind !== null && !isLogKind(kind)) return { error: `kind must be one of ${LOG_KINDS.join(", ")}, not ${JSON.stringify(kind.slice(0, 40))}` };
  return { ask: kind === null ? { sinceMs } : { sinceMs, kind } };
}
