// @ts-check
/**
 * The monitoring store's failed units and repeated errors (HEY-289): `GET /api/monitoring/errors?since=<epoch ms>&host=&unit=`.
 *
 * Read only. `atomaut errors` and the MCP's `errors` read here, so that no run is given the store's ports or Grafana's password. A `since` more than the store's 30 days back and a host or unit that is not a
 * name are refused with a 400; a board with no `tickets.monitoring.logs` answers 404 and says which board to ask; a store that does not answer is a 502, never an empty list. The ticket hook refuses a run that
 * calls this path itself, as it does every route in `mcp-routes.ts`.
 * @module
 */
import { type ErrorsAsk, isName, readErrors } from "./failure-alerts/errors.ts";

/** What the route reads through: the board's clock, and VictoriaLogs' address, or null when this board is told of none. */
export type ErrorsRouteDeps = Readonly<{ now: () => number; monitoringLogs?: string | null }>;

/** The store keeps 30 days. The slack is for a caller that asked for exactly 30 days, a moment before this clock was read. */
const MAX_BACK_MS = 30 * 86_400_000 + 300_000;

type Answer = [number, unknown];

const refuse = (status: number, error: string): Answer => [status, { error }];

/** `GET /api/monitoring/errors` (the `method` and `path`), with `query`, read through `deps`. Undefined for any other request. */
export async function errorsRoute(deps: ErrorsRouteDeps, { method, path, query }: Readonly<{ method: string; path: string; query: URLSearchParams }>): Promise<Answer | undefined> {
  if (method !== "GET" || path !== "/api/monitoring/errors") return undefined;
  const logs = deps.monitoringLogs ?? null;
  if (logs === null) return refuse(404, "this board reads no monitoring store: tickets.monitoring.logs is set on the store host's board (docs/guide/monitoring.md)");
  const named = errorsAskOf(query, deps.now());
  return "error" in named ? refuse(400, named.error) : readAnswer(logs, named.ask);
}

/** What the store at `logs` answers `ask`, or why it could not be read. */
async function readAnswer(logs: string, ask: ErrorsAsk): Promise<Answer> {
  try {
    return [200, await readErrors(logs, ask)];
  } catch (error) {
    return refuse(502, `the monitoring store could not be read: ${String((error as Error).message)}`);
  }
}

/** The ask `query` names at `now`, or why it names none. PURE. */
function errorsAskOf(query: URLSearchParams, now: number): Readonly<{ ask: ErrorsAsk }> | Readonly<{ error: string }> {
  const sinceMs = Number(query.get("since") ?? Number.NaN);
  if (!Number.isFinite(sinceMs) || sinceMs < now - MAX_BACK_MS) return { error: "since must be a time in milliseconds since the epoch, at most 30 days back" };
  const names = (["host", "unit"] as const).flatMap((field) => {
    const value = query.get(field);
    return value === null ? [] : [[field, value] as const];
  });
  const bad = names.find(([, value]) => !isName(value));
  if (bad !== undefined) return { error: `${bad[0]} must be a ${bad[0]}'s name` };
  return { ask: { sinceMs, ...Object.fromEntries(names) } };
}
