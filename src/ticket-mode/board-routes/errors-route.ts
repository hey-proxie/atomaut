// @ts-check
/**
 * Failed units and repeated errors (HEY-289): `GET /api/monitoring/errors?since=<epoch ms>&host=&unit=`.
 *
 * Read only. `atomaut errors` and the MCP's `errors` read here, so that no run is given the store's ports or Grafana's password. A board with `tickets.monitoring.logs` answers from the store, at most 30 days back.
 * A board with `metrics` and no `logs` asks the read door there (HEY-592), and answers from its own journal, saying so first, when the door cannot be read and the journal can answer the ask. A board with
 * neither answers from its own host's journal (HEY-321), at most 24 hours back, and refuses another host's name with a 404. Every answer of a store, and of the journal in a store's place, passes the secret patterns. A `since` too far back and a host or unit
 * that is not a name are refused with a 400; a read that fails is an error, never an empty list. The ticket hook refuses a run that calls this path itself, as it does every route in `mcp-routes.ts`.
 * @module
 */
import { JournalRefusalError, ownJournal } from "../../monitoring/own-journal/reader.ts";
import type { OwnJournal } from "../../monitoring/own-journal/reader.types.ts";
import { isName, readErrors } from "../failure-alerts/errors.ts";
import type { ErrorsAsk, ErrorsRead } from "../failure-alerts/errors.types.ts";
import { askDoor, DoorUnreadError } from "../monitoring-read/door-client.ts";
import { safeWords, scrubbedErrors } from "../monitoring-read/scrub.ts";
import type { DoorReach, ErrorsAskOutcome, ErrorsRouteDependencies, ErrorsRouteRequest, Refusal, SourceReach } from "./errors-route.types.ts";
import type { Answer } from "./index.types.ts";

const HOUR_MS = 3_600_000;
/** For a caller that asked for exactly the limit, a moment before this clock was read. */
const SLACK_MS = 300_000;
/** The store keeps 30 days. */
export const STORE_REACH: SourceReach = { backMs: 30 * 24 * HOUR_MS + SLACK_MS, refusal: "since must be a time in milliseconds since the epoch, at most 30 days back" };
/** A host's own journal is read while the client waits, so only a day of it. */
const JOURNAL_REACH: SourceReach = { backMs: 24 * HOUR_MS + SLACK_MS,
  refusal: "since must be at most 24 hours back on a board that reads its host's own journal: ask on the store host's board for more (docs/guide/monitoring.md)" };

const refuse = (status: number, error: string): Answer => [status, { error }];

/** `GET /api/monitoring/errors` (the `method` and `path`), with `query`, read through `dependencies`. Undefined for any other request. */
export async function errorsRoute(dependencies: ErrorsRouteDependencies, { method, path, query }: ErrorsRouteRequest): Promise<Answer | undefined> {
  if (method !== "GET" || path !== "/api/monitoring/errors") return undefined;
  const { monitoringLogs: logs, monitoringMetrics: metrics } = dependencies;
  const hasStore = logs !== undefined || metrics !== undefined;
  const named = errorsAskOf(query, dependencies.now(), hasStore ? STORE_REACH : JOURNAL_REACH);
  if ("error" in named) return refuse(400, named.error);
  return sourceAnswer(dependencies, named.ask);
}

/** What answers `ask` of what `dependencies` name: the store of this host, the read door of the other, or this host's journal. */
function sourceAnswer(dependencies: ErrorsRouteDependencies, ask: ErrorsAsk): Promise<Answer> {
  const { monitoringLogs: logs, monitoringMetrics: metrics, journal = ownJournal } = dependencies;
  if (logs !== undefined) return storeAnswer(logs, ask);
  if (metrics !== undefined) return doorAnswer({ address: metrics, journal, now: dependencies.now() }, ask);
  return journalAnswer(journal, ask);
}

/** What the store at `logs` answers `ask`, or why it could not be read. */
async function storeAnswer(logs: string, ask: ErrorsAsk): Promise<Answer> {
  try {
    return [200, await scrubbedErrors(await readErrors(logs, ask))];
  } catch (error) {
    return refuse(502, `the monitoring store could not be read: ${String((error as Error).message)}`);
  }
}

/** What the read door of `reach` answers `ask`, or, when it answers none, what stands in for it. */
async function doorAnswer(reach: DoorReach, ask: ErrorsAsk): Promise<Answer> {
  try {
    return await passedOn(reach, ask);
  } catch (error) {
    if (error instanceof DoorUnreadError) return insteadOfDoor(reach, ask, error.message);
    throw error;
  }
}

async function passedOn(reach: DoorReach, ask: ErrorsAsk): Promise<Answer> {
  const { status, body } = await askDoor(reach.address, "errors", parametersOf(ask));
  if (status !== 200) return insteadOfDoor(reach, ask, `the monitoring store on the other host could not be read: ${safeWords(body["error"])}`);
  return [200, await scrubbedErrors(body as ErrorsRead)];
}

function parametersOf({ sinceMs, host, unit }: ErrorsAsk): URLSearchParams {
  return new URLSearchParams({ since: String(sinceMs), ...(host !== undefined && { host }), ...(unit !== undefined && { unit }) });
}

/** The `journal` in the store's place, saying `why` first; a 502 with `why` for an `ask` it cannot answer: another host, or further back than it is read at `now`. */
async function insteadOfDoor({ journal, now }: DoorReach, ask: ErrorsAsk, why: string): Promise<Answer> {
  const isOtherHost = ask.host !== undefined && ask.host !== journal.host;
  if (isOtherHost || ask.sinceMs < now - JOURNAL_REACH.backMs) return refuse(502, why);
  const [status, body] = await readOfJournal(journal, ask);
  return status === 200 ? [200, { ...(await scrubbedJournal(body as ErrorsRead)), storeDown: why }] : refuse(502, `${why}. ${(body as Refusal).error}`);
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
    if (error instanceof JournalRefusalError) return refuse(error.status, error.message);
    return refuse(502, `this host's journal could not be read: ${String((error as Error).message)}`);
  }
}

/** A journal's `read` checked as a store's is, its `ownHost` and `partial` kept. */
async function scrubbedJournal(read: ErrorsRead): Promise<ErrorsRead> {
  const { ownHost, partial } = read;
  return { ...(await scrubbedErrors(read)), ...(ownHost !== undefined && { ownHost }), ...(partial !== undefined && { partial }) };
}

/** The ask `query` names at `now` of a source that reaches `reach` back, or why it names none. PURE. */
function errorsAskOf(query: URLSearchParams, now: number, reach: SourceReach): ErrorsAskOutcome {
  const sinceMs = Number(query.get("since") ?? NaN);
  if (!Number.isFinite(sinceMs) || sinceMs < now - reach.backMs) return { error: reach.refusal };
  const names = (["host", "unit"] as const).flatMap((field) => {
    const value = query.get(field);
    return value === null ? [] : [[field, value] as const];
  });
  const bad = names.find(([, value]) => !isName(value));
  if (bad !== undefined) return { error: `${bad[0]} must be a ${bad[0]}'s name` };
  return { ask: { sinceMs, ...Object.fromEntries(names) } };
}
