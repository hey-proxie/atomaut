// @ts-check
/**
 * A search of one host's stored lines (HEY-582): `GET /api/monitoring/journal?host=&match=&since=<epoch ms>&until=&unit=`.
 *
 * Read only. `atomaut ticket:journal` reads here, so that no run is given the store's port. The store reaches 30 days back. A query that names no ask is refused with a 400. A search that cannot be answered gives no count:
 * a 404 for a board with no store, and for a store with no line of the host or the unit, and a 502 for a store that does not answer. The ticket hook refuses a run that calls this path itself.
 * @module
 */
import { isName } from "../failure-alerts/errors.ts";
import { JournalSilenceError, readJournal } from "../failure-alerts/journal.ts";
import type { JournalAsk } from "../failure-alerts/journal.types.ts";
import { STORE_REACH } from "./errors-route.ts";
import type { Answer } from "./index.types.ts";
import type { JournalAskOutcome, JournalRouteDependencies, JournalRouteRequest } from "./journal-route.types.ts";

const refuse = (status: number, error: string): Answer => [status, { error }];

/** `GET /api/monitoring/journal` (the `method` and `path`), with `query`, read through `dependencies`. Undefined for any other request. */
export async function journalRoute(dependencies: JournalRouteDependencies, { method, path, query }: JournalRouteRequest): Promise<Answer | undefined> {
  if (method !== "GET" || path !== "/api/monitoring/journal") return undefined;
  const named = journalAskOf(query, dependencies.now());
  if ("error" in named) return refuse(400, named.error);
  const logs = dependencies.monitoringLogs;
  if (logs === undefined) return refuse(404, "this board has no log store (tickets.monitoring.logs): ask on the store host's board, or search from here with `atomaut monitoring logs` (docs/guide/monitoring.md)");
  return storeAnswer(logs, named.ask);
}

async function storeAnswer(logs: string, ask: JournalAsk): Promise<Answer> {
  try {
    return [200, await readJournal(logs, ask)];
  } catch (error) {
    if (error instanceof JournalSilenceError) return refuse(404, error.message);
    return refuse(502, `the monitoring store could not be read: ${String((error as Error).message)}`);
  }
}

/** The ask `query` names at `now`, or why it names none. PURE. */
function journalAskOf(query: URLSearchParams, now: number): JournalAskOutcome {
  const host = query.get("host") ?? "";
  if (!isName(host)) return { error: "host must be a host's name" };
  const unit = query.get("unit") ?? undefined;
  if (unit !== undefined && !isName(unit)) return { error: "unit must be a unit's name" };
  const match = query.get("match") ?? "";
  if (match === "") return { error: "match must be the text to look for" };
  return windowedAsk({ host, match, ...(unit !== undefined && { unit }) }, query, now);
}

/** `named` over the window `query` names at `now`, or why it names none. PURE. */
function windowedAsk(named: Omit<JournalAsk, "sinceMs" | "untilMs">, query: URLSearchParams, now: number): JournalAskOutcome {
  const sinceMs = Number(query.get("since") ?? NaN);
  if (!Number.isFinite(sinceMs) || sinceMs < now - STORE_REACH.backMs) return { error: STORE_REACH.refusal };
  const untilMs = Number(query.get("until") ?? now);
  if (!Number.isFinite(untilMs) || untilMs <= sinceMs) return { error: "until must be a time after since" };
  return { ask: { ...named, sinceMs, untilMs } };
}
