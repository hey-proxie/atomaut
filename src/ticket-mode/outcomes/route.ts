// @ts-check

import { readFileSync } from "node:fs";
import { latestOutcomes, outcomesPath, readOutcomes } from "./outcome-record.ts";
import { PRICED_AT, PRICES_KEY, pricesOf } from "./prices-config.ts";
import { ticketsBlock } from "../settings/settings.ts";
import { type OutcomeWindow, rollupOf } from "./rollup.ts";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** What the route reads: the board's state folder, the host file and the clock. */
export type OutcomesReads = Readonly<{ stateDir: string; hostPath: string; now: number }>;

/**
 * The answer to `GET /api/outcomes`: 200 with the rollups, 400 naming a query that is not a window, or 500 naming the log or the host file that could not be read.
 * The log and the host file are read fresh on each request, so a run that just ended is in the log, and a price changed in the host file's `tickets.prices` is in force without a restart. An unreadable log or price table is an error, never an empty rollup.
 * @param reads the board's state folder, the host file and the clock
 * @param reads.stateDir the board's state folder
 * @param reads.hostPath the host file the prices are read from
 * @param reads.now the clock, which ends the window when the query names no `to`
 * @param query the request's query string, with `from` and `to`
 */
export function outcomesAnswer({ stateDir, hostPath, now }: OutcomesReads, query: URLSearchParams): [number, unknown] {
  const window = windowOrError(query, now);
  if (typeof window === "string") return [400, { error: window }];
  return rollupAnswer({ stateDir, hostPath, window });
}

function windowOrError(query: URLSearchParams, now: number): OutcomeWindow | string {
  try {
    return windowOf(query, now);
  } catch (err) {
    return (err as Error).message;
  }
}

function rollupAnswer({ stateDir, hostPath, window }: { stateDir: string; hostPath: string; window: OutcomeWindow }): [number, unknown] {
  try {
    return [200, rollupOf(latestOutcomes(readOutcomes(outcomesPath(stateDir))), window, { prices: pricesNow(hostPath), pricedAt: PRICED_AT })];
  } catch (err) {
    return [500, { error: (err as Error).message }];
  }
}

/** The prices the host file at `hostPath` names now. THROWS naming the file or the field when it cannot be read. */
function pricesNow(hostPath: string): ReturnType<typeof pricesOf> {
  return pricesOf(ticketsBlock(readHostFile(hostPath)).prices);
}

function readHostFile(hostPath: string): unknown {
  try {
    return JSON.parse(readFileSync(hostPath, "utf8"));
  } catch (err) {
    throw new Error(`the host file ${hostPath}, which ${PRICES_KEY} is read from, could not be read (${(err as Error).message})`);
  }
}

/**
 * The window the query names. THROWS when an end is not a time, or `from` is not before `to`. PURE.
 * Each of `from` and `to` takes an ISO date or time or a number of ms; `to` defaults to now and `from` to seven days before `to`.
 * @param query the request's query string
 * @param now the clock's time, the end of the window by default
 */
export function windowOf(query: URLSearchParams, now: number): OutcomeWindow {
  const to = timeOf(query, "to", now);
  const from = timeOf(query, "from", to - WEEK_MS);
  if (from >= to) throw new RangeError(`from (${new Date(from).toISOString()}) must be before to (${new Date(to).toISOString()})`);
  return { from, to };
}

/**
 * One end of the window from the query, or `fallback` when it is absent. THROWS naming the parameter when it is not a time. PURE.
 * @param query the request's query string
 * @param name the parameter to read, `from` or `to`
 * @param fallback the time used when the parameter is absent
 */
function timeOf(query: URLSearchParams, name: string, fallback: number): number {
  const text = query.get(name);
  if (text === null || text === "") return fallback;
  const at = /^\d+$/.test(text) ? Number(text) : Date.parse(text);
  if (Number.isNaN(at)) throw new RangeError(`${name} must be an ISO date or time, or a number of ms, not ${JSON.stringify(text)}`);
  return at;
}
