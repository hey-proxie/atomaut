/**
 * The turns of a store summed in dollars, by day, row, cause or session.
 */
import { COST_PRECISION, costOf } from "../../../ticket-mode/outcomes/prices.ts";
import type { TraceEvent } from "../event-types.ts";
import type { CostBy, CostReport, CostRow, PricedTurn } from "./cost-report.types.ts";

/** What Claude Code's own cost display reads a cache-read token at, per million (the stored value was priced at it until 2026-10-08, and `PRICES` holds the page's rate). */
export const CLIENT_CACHE_READ_RATE = 0.2;

export const COST_BY: CostBy[] = ["day", "row", "cause", "session"];

const NO_KEY = { row: "(no row)", cause: "(no cause)" };

/**
 * The turns of a store summed by `day` (UTC), `row`, `cause` or `session`: each turn ONCE (the caller hands in one event per id) and priced from `PRICES` at the call, never from the stored
 * `costUsd` (a stored value that disagrees is not the one summed). `usdAtClientRate` is the same turns with every cache-read token priced at `CLIENT_CACHE_READ_RATE`, so the two differ by
 * the cache-read tokens times the gap between that rate and the model's own. A turn with no price (or no tokens) is counted in `unpriced` and adds no dollars, which is not the same as free.
 * @param events the events of the store, turns among them
 * @param by the key the turns are summed under: a day, a row, a cause or a session
 * @param since the time from which turns count, or `null` to count them all
 * @returns the rows by key, and the total, in which a turn counts once however many rows it is on
 */
export function costBy(events: TraceEvent[], by: CostBy, since: number | null = null): CostReport {
  const isEarly = (event: TraceEvent) => since !== null && event.at < since;
  const priced = events.filter((event) => event.kind === "turn" && !isEarly(event)).map(pricedTurn);
  let total = emptyCostRow("total");
  for (const one of priced) total = addedCost(total, one);
  const rows = new Map<string, CostRow>();
  for (const one of priced) for (const key of costKeys(one.turn, by)) rows.set(key, addedCost(rows.get(key) ?? emptyCostRow(key), one));
  return { rows: rows.values().toArray().map(settledCostRow).toSorted((a, b) => a.key.localeCompare(b.key, "en", { numeric: true })), total: settledCostRow(total) };
}

function emptyCostRow(key: string): CostRow {
  return { key, turns: 0, unpriced: 0, usd: 0, usdAtClientRate: 0 };
}

function addedCost(row: CostRow, { usd, atClient }: PricedTurn): CostRow {
  if (usd === null || atClient === null) return { ...row, turns: row.turns + 1, unpriced: row.unpriced + 1 };
  return { ...row, turns: row.turns + 1, usd: row.usd + usd, usdAtClientRate: row.usdAtClientRate + atClient };
}

function settledCostRow(row: CostRow): CostRow {
  return { ...row, usd: Math.round(row.usd * COST_PRECISION) / COST_PRECISION, usdAtClientRate: Math.round(row.usdAtClientRate * COST_PRECISION) / COST_PRECISION };
}

function pricedTurn(turn: TraceEvent) {
  const usd = turn.tokens ? costOf(turn.model, turn.tokens) : null;
  const atClient = turn.tokens ? costOf(turn.model, turn.tokens, CLIENT_CACHE_READ_RATE) : null;
  return { turn, usd, atClient };
}

/**
 * The keys a turn is reported under. A turn on SEVERAL rows (`rows`, `row` null) is under each of them, as `DEFINITIONS` says, so the rows of a `--by row` are not to be added.
 * @param event the turn
 * @param by the key the turns are summed under
 */
function costKeys(event: TraceEvent, by: CostBy): string[] {
  if (by === "day") return [new Date(event.at).toISOString().slice(0, "YYYY-MM-DD".length)];
  if (by === "session") return [event.session];
  if (by === "cause") return [event.cause ?? NO_KEY.cause];
  if (event.row !== null) return [`#${event.row}`];
  return event.rows && event.rows.length > 0 ? event.rows.map((row) => `#${row}`) : [NO_KEY.row];
}
