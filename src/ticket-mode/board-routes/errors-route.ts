// @ts-check
/**
 * Failed units and repeated errors (HEY-289): `GET /api/monitoring/errors?since=<epoch ms>&host=&unit=`.
 *
 * Read only. `atomaut errors` and the MCP's `errors` read here, so that no run is given the store's ports or Grafana's password. A board with `tickets.monitoring.logs` answers from the store, at most 30 days back.
 * A board without it answers from its own host's journal (HEY-321), at most 24 hours back, and refuses another host's name with a 404. A `since` too far back and a host or unit that is not a name are refused
 * with a 400; a read that fails is an error, never an empty list. The ticket hook refuses a run that calls this path itself, as it does every route in `mcp-routes.ts`.
 * @module
 */
import { JournalRefusal, ownJournal } from "../../monitoring/own-journal/reader.ts";
import type { OwnJournal } from "../../monitoring/own-journal/reader.types.ts";
import { type ErrorsAsk, isName, readErrors } from "../failure-alerts/errors.ts";

/** What the route reads through: the board's clock, VictoriaLogs' address, or null when this board is told of none, and then this host's own journal. */
export type ErrorsRouteDeps = Readonly<{ now: () => number; monitoringLogs?: string | null; journal?: OwnJournal }>;

/** How far back one source is read, and what is said of a `since` before that. */
type Reach = Readonly<{ backMs: number; refusal: string }>;

const HOUR_MS = 3_600_000;
/** For a caller that asked for exactly the limit, a moment before this clock was read. */
const SLACK_MS = 300_000;
/** The store keeps 30 days. */
const STORE_REACH: Reach = { backMs: 30 * 24 * HOUR_MS + SLACK_MS, refusal: "since must be a time in milliseconds since the epoch, at most 30 days back" };
/** A host's own journal is read while the client waits, so only a day of it. */
const JOURNAL_REACH: Reach = { backMs: 24 * HOUR_MS + SLACK_MS,
  refusal: "since must be at most 24 hours back on a board that reads its host's own journal: ask on the store host's board for more (docs/guide/monitoring.md)" };

type Answer = [number, unknown];

const refuse = (status: number, error: string): Answer => [status, { error }];

/** `GET /api/monitoring/errors` (the `method` and `path`), with `query`, read through `deps`. Undefined for any other request. */
export async function errorsRoute(deps: ErrorsRouteDeps, { method, path, query }: Readonly<{ method: string; path: string; query: URLSearchParams }>): Promise<Answer | undefined> {
  if (method !== "GET" || path !== "/api/monitoring/errors") return undefined;
  const logs = deps.monitoringLogs ?? null;
  const named = errorsAskOf(query, deps.now(), logs === null ? JOURNAL_REACH : STORE_REACH);
  if ("error" in named) return refuse(400, named.error);
  return logs === null ? journalAnswer(deps.journal ?? ownJournal, named.ask) : storeAnswer(logs, named.ask);
}

/** What the store at `logs` answers `ask`, or why it could not be read. */
async function storeAnswer(logs: string, ask: ErrorsAsk): Promise<Answer> {
  try {
    return [200, await readErrors(logs, ask)];
  } catch (error) {
    return refuse(502, `the monitoring store could not be read: ${String((error as Error).message)}`);
  }
}

/** What this host's `journal` answers `ask`, or why it answers none. Another host is refused: an empty list would read as "nothing failed there". */
async function journalAnswer(journal: OwnJournal, ask: ErrorsAsk): Promise<Answer> {
  if (ask.host !== undefined && ask.host !== journal.host) {
    return refuse(404, `this board reads only ${journal.host}'s own journal: ask for ${ask.host} on the store host's board (docs/guide/monitoring.md)`);
  }
  return readOfJournal(journal, ask);
}

/** What `journal` holds for `ask`, or why it could not be read. */
async function readOfJournal(journal: OwnJournal, ask: ErrorsAsk): Promise<Answer> {
  try {
    return [200, await journal.read(ask)];
  } catch (error) {
    if (error instanceof JournalRefusal) return refuse(error.status, error.message);
    return refuse(502, `this host's journal could not be read: ${String((error as Error).message)}`);
  }
}

/** The ask `query` names at `now` of a source that reaches `reach` back, or why it names none. PURE. */
function errorsAskOf(query: URLSearchParams, now: number, reach: Reach): Readonly<{ ask: ErrorsAsk }> | Readonly<{ error: string }> {
  const sinceMs = Number(query.get("since") ?? Number.NaN);
  if (!Number.isFinite(sinceMs) || sinceMs < now - reach.backMs) return { error: reach.refusal };
  const names = (["host", "unit"] as const).flatMap((field) => {
    const value = query.get(field);
    return value === null ? [] : [[field, value] as const];
  });
  const bad = names.find(([, value]) => !isName(value));
  if (bad !== undefined) return { error: `${bad[0]} must be a ${bad[0]}'s name` };
  return { ask: { sinceMs, ...Object.fromEntries(names) } };
}
