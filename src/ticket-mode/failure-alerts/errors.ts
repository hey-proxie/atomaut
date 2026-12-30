// @ts-check
/**
 * The failed units and the repeated errors of the monitoring store's lines (HEY-289), for `atomaut errors` and the MCP's `errors`: what the dashboard shows, asked of VictoriaLogs by the board, which is the only
 * reader besides Grafana. The queries count a line under the same kind as the dashboard and the alert rules do.
 * @module
 */
import { setTimeout as sleep } from "node:timers/promises";

import type { AskedResponse, ErrorsAsk, ErrorsRead, FailedUnit, QueryPair, Reading, ReadThrough, RepeatedError, StorePost } from "./errors.types.ts";

/** A line that ends with an error code (`error-line.ts`) is counted under `error=<code>`, not under its words. The rules and the dashboard hold this same text. */
export const CODE_KIND = "| extract_regexp \" error=(?P<code>[a-z][a-z-]*)( ticket=[A-Za-z0-9_-]+)?( run=[^ ]+)?$\" from _msg | format if (code:*) \"error=<code>\" as kind";

export const FAILED_UNITS_SHOWN = 30;
export const ERRORS_SHOWN = 20;
/** How long one read may take, both queries and their waits together: under the 20 s the board's client waits. */
const READ_MS = 15_000;
/** The waits before a query the store had no memory for is asked again. */
const RETRY_AFTER_MS = [250, 500, 1000];

/** Whether `value` is a host or unit name, which is all a filter may hold: anything else could add to the query. */
export const isName = (value: string): boolean => /^[A-Za-z0-9_.@:\\-]+$/.test(value);

/** The filter that holds a line's `field` to exactly `value`, with a space before it, or nothing when no value is given. */
export const exactFilter = (field: string, value: string | undefined): string => (value === undefined ? "" : ` ${field}:=${JSON.stringify(value)}`);

/** What the store at `logs` holds for `ask`, read within `readMs` through `post` when given. The queries run one after the other, so that one read cannot refuse itself. */
export async function readErrors(logs: string, ask: ErrorsAsk, { readMs = READ_MS, post }: ReadThrough = {}): Promise<ErrorsRead> {
  const queries = queriesOf(ask);
  const reading = { logs, sinceMs: ask.sinceMs, untilMs: ask.untilMs, signal: AbortSignal.timeout(readMs), post };
  const failed = await storeRows(reading, queries.failedUnits);
  const errors = await storeRows(reading, queries.errors);
  return { since: ask.sinceMs, failedUnits: failed.map(failedUnitOf), errors: errors.map(errorOf) };
}

/** The two queries of an ask's `host` and `unit`: the failed units, and the repeated errors. PURE. */
export function queriesOf({ host, unit }: ErrorsAsk): QueryPair {
  const only = `${exactFilter("host", host)}${exactFilter("unit", unit)}`;
  return {
    failedUnits: `event:in(failed, restart)${only} | stats by (host, unit) count() if (event:=failed) failed, count() if (event:=restart) restarts, max(_time) last | sort by (failed desc, restarts desc) | limit ${FAILED_UNITS_SHOWN}`,
    errors: `level:=error${only} | copy _msg kind | collapse_nums at kind prettify ${CODE_KIND} | stats by (host, unit, kind) count() total, any(_msg) example | first ${ERRORS_SHOWN} by (total desc)`,
  };
}

const failedUnitOf = ({ host = "", unit = "", failed, restarts, last = "" }: Record<string, string>): FailedUnit => ({ host, unit, failed: Number(failed), restarts: Number(restarts), last });
const errorOf = ({ host = "", unit = "", kind = "", total, example = "" }: Record<string, string>): RepeatedError => ({ host, unit, kind, total: Number(total), example });

/**
 * The rows of `query` in the store and over the lines that `reading` names. A refusal for want of memory is asked again after each wait in `RETRY_AFTER_MS`. THROWS when the store does not answer, and in one line without the query
 * when it stays short of memory.
 */
export async function storeRows(reading: Reading, query: string): Promise<Record<string, string>[]> {
  for (let refused = 0; ; refused += 1) {
    const answered = await answerOf(reading, query, refused);
    if (answered !== null) return answered;
  }
}

/** The rows of one try of `query` over the lines `reading` names, or null after the wait that a refusal for want of memory is asked again after; `refused` counts the refusals before this try. */
async function answerOf(reading: Reading, query: string, refused: number): Promise<Record<string, string>[] | null> {
  const { response, text } = await askedWithin(reading, query, refused);
  if (response.ok) return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Record<string, string>);
  if (response.status !== 400 || !text.includes("not enough memory")) throw new Error(`${reading.logs} answered ${response.status}: ${text.slice(0, 200)}`);
  const wait = RETRY_AFTER_MS[refused];
  if (wait === undefined) throw shortOfMemory(refused + 1);
  await sleep(wait);
  return null;
}

/** One try of `query` over the lines `reading` names; after `refused` refusals for want of memory, a read given up says so in its line. */
async function askedWithin(reading: Reading, query: string, refused: number): Promise<AskedResponse> {
  try {
    return await asked(reading, query);
  } catch (error: unknown) {
    throw refused > 0 && reading.signal.aborted ? shortOfMemory(refused) : error;
  }
}

/** The one line said of a query the store refused `times` times for want of memory. */
function shortOfMemory(times: number): Error {
  return new Error(`it is short of memory and refused the query ${times === 1 ? "once" : `${times} times`}. Run this again in a minute, or ask for a shorter time (since).`);
}

/** One try of `query` against the store at `logs`, over the lines since `sinceMs`, to `untilMs` when given, sent through `post` and given up at `signal`. */
async function asked({ logs, sinceMs, untilMs, signal, post = posted }: Reading, query: string): Promise<AskedResponse> {
  const body = new URLSearchParams({ query, start: new Date(sinceMs).toISOString(), ...(untilMs !== undefined && { end: new Date(untilMs).toISOString() }) });
  return post(`${logs}/select/logsql/query`, body, signal);
}

/** The whole answer to `body` posted to `url`, given up at `signal`. */
const posted: StorePost = async (url, body, signal) => {
  const response = await fetch(url, { method: "POST", body, signal });
  return { response, text: await response.text() };
};

const LINE_CHARS = 200;
const cut = (text: string): string => (text.length <= LINE_CHARS ? text : `${text.slice(0, LINE_CHARS)}…`);

/**
 * A read as text: whether the store was out of reach (`storeDown`), since when (`since`), whose lines (`ownHost`, `partial`), what was left out (`hidden`, and the answer's `cut`, called `left` here), the failed units (`failedUnits`), then the repeated errors
 * (`errors`), each with its count and an example line. PURE.
 */
export function errorsText({ since, failedUnits, errors, ownHost, partial, hidden, cut: left, storeDown }: ErrorsRead): string {
  const down = storeDown === undefined ? "" : `The monitoring store could not be reached (${storeDown}). `;
  const head = `${down}Since ${new Date(since).toISOString().slice(0, 16)}Z${coverageOf(ownHost, partial)}`;
  const notes = leftOut(hidden, left);
  if (failedUnits.length === 0 && errors.length === 0) return [`${head}: no failed unit and no error line.`, ...notes].join("\n");
  const units = failedUnits.map(({ host, unit, failed, restarts, last }) => `  ${host} ${unit}: failed ${failed}, restarted ${restarts}, last ${last.slice(0, 16)}Z`);
  const lines = errors.map(({ host, unit, total, example }) => `  ${total}× ${host} ${unit}: ${cut(example)}`);
  return [`${head}.`, ...notes, "Failed or restarted units:", ...(units.length === 0 ? ["  none"] : units), "Repeated errors:", ...(lines.length === 0 ? ["  none"] : lines)].join("\n");
}

/** What a read left out, one line each: the rows `hidden` for a secret, and each of the `cuts` made for a limit. PURE. */
export function leftOut(hidden: number | undefined, cuts: readonly string[] = []): string[] {
  const secret = hidden === undefined ? [] : [`Hidden: ${hidden} row(s) that look like they hold a secret.`];
  return [...secret, ...cuts.map((each) => `Cut: ${each}.`)];
}

/** Which lines a read covers (`ownHost`'s, and only some with `partial`), to follow its time: nothing for the store's, which holds every host's. PURE. */
function coverageOf(ownHost: string | undefined, partial: boolean | undefined): string {
  if (ownHost === undefined) return "";
  const missing = partial === true ? " (the board's user cannot read all of it: other users' and system units are missing)" : "";
  return `, from ${ownHost}'s own journal only${missing}`;
}
