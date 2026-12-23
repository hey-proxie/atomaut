// @ts-check
/**
 * The failed units and the repeated errors of the monitoring store's lines (HEY-289), for `atomaut errors` and the MCP's `errors`: what the dashboard shows, asked of VictoriaLogs by the board, which is the only
 * reader besides Grafana. The queries count a line under the same kind as the dashboard and the alert rules do.
 * @module
 */

/** A line that ends with an error code (`error-line.ts`) is counted under `error=<code>`, not under its words. The rules and the dashboard hold this same text. */
export const CODE_KIND = "| extract_regexp \" error=(?P<code>[a-z][a-z-]*)( ticket=[A-Za-z0-9_-]+)?( run=[^ ]+)?$\" from _msg | format if (code:*) \"error=<code>\" as kind";

/** What is asked for: the lines since `sinceMs`, of one host and one unit when named. */
export type ErrorsAsk = Readonly<{ sinceMs: number; host?: string; unit?: string }>;

export type FailedUnit = Readonly<{ host: string; unit: string; failed: number; restarts: number; last: string }>;
export type RepeatedError = Readonly<{ host: string; unit: string; kind: string; total: number; example: string }>;
export type ErrorsRead = Readonly<{ since: number; failedUnits: readonly FailedUnit[]; errors: readonly RepeatedError[] }>;

const FAILED_UNITS_SHOWN = 30;
const ERRORS_SHOWN = 20;
const READ_MS = 15_000;

/** Whether `value` is a host or unit name, which is all a filter may hold: anything else could add to the query. */
export const isName = (value: string): boolean => /^[A-Za-z0-9_.@:\\-]+$/.test(value);

const exact = (field: string, value: string | undefined): string => (value === undefined ? "" : ` ${field}:=${JSON.stringify(value)}`);

/** What the store at `logs` holds for `ask`. */
export async function readErrors(logs: string, ask: ErrorsAsk): Promise<ErrorsRead> {
  const queries = queriesOf(ask);
  const [failed, errors] = await Promise.all([rows(logs, queries.failedUnits, ask.sinceMs), rows(logs, queries.errors, ask.sinceMs)]);
  return { since: ask.sinceMs, failedUnits: failed.map(failedUnitOf), errors: errors.map(errorOf) };
}

/** The two queries of an ask's `host` and `unit`: the failed units, and the repeated errors. PURE. */
export function queriesOf({ host, unit }: ErrorsAsk): Readonly<{ failedUnits: string; errors: string }> {
  const only = `${exact("host", host)}${exact("unit", unit)}`;
  return {
    failedUnits: `event:in(failed, restart)${only} | stats by (host, unit) count() if (event:=failed) failed, count() if (event:=restart) restarts, max(_time) last | sort by (failed desc, restarts desc) | limit ${FAILED_UNITS_SHOWN}`,
    errors: `level:=error${only} | copy _msg kind | collapse_nums at kind prettify ${CODE_KIND} | stats by (host, unit, kind) count() total, any(_msg) example | first ${ERRORS_SHOWN} by (total desc)`,
  };
}

const failedUnitOf = ({ host = "", unit = "", failed, restarts, last = "" }: Record<string, string>): FailedUnit => ({ host, unit, failed: Number(failed), restarts: Number(restarts), last });
const errorOf = ({ host = "", unit = "", kind = "", total, example = "" }: Record<string, string>): RepeatedError => ({ host, unit, kind, total: Number(total), example });

/** The rows of `query` over the lines since `sinceMs` in the store at `logs`. THROWS when it does not answer. */
async function rows(logs: string, query: string, sinceMs: number): Promise<Record<string, string>[]> {
  const body = new URLSearchParams({ query, start: new Date(sinceMs).toISOString() });
  const response = await fetch(`${logs}/select/logsql/query`, { method: "POST", body, signal: AbortSignal.timeout(READ_MS) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${logs} answered ${response.status}: ${text.slice(0, 200)}`);
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Record<string, string>);
}

const LINE_CHARS = 200;
const cut = (text: string): string => (text.length <= LINE_CHARS ? text : `${text.slice(0, LINE_CHARS)}…`);

/** A read as text: since when (`since`), the failed units (`failedUnits`), then the repeated errors (`errors`), each with its count and an example line. PURE. */
export function errorsText({ since, failedUnits, errors }: ErrorsRead): string {
  const head = `Since ${new Date(since).toISOString().slice(0, 16)}Z`;
  if (failedUnits.length === 0 && errors.length === 0) return `${head}: no failed unit and no error line.`;
  const units = failedUnits.map(({ host, unit, failed, restarts, last }) => `  ${host} ${unit}: failed ${failed}, restarted ${restarts}, last ${last.slice(0, 16)}Z`);
  const lines = errors.map(({ host, unit, total, example }) => `  ${total}× ${host} ${unit}: ${cut(example)}`);
  return [`${head}.`, "Failed or restarted units:", ...(units.length === 0 ? ["  none"] : units), "Repeated errors:", ...(lines.length === 0 ? ["  none"] : lines)].join("\n");
}
