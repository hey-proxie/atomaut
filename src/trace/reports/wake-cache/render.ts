/**
 * The wake-cache report as text: the definitions of its figures, and a block per seat.
 */

import { NOT_DERIVABLE } from "../../aggregate/constants.ts";
import type { ActionFigures,ColdFigures, MoneyOptions, RenderExtra, SeatFigures, WakeCacheReport } from "../wake-cache.types.ts";
import { REVIEWERS } from "./seats.ts";

const PERCENT = 100;

const SHARE_DECIMALS = 1;

const COST_DECIMALS = 4;

export const DEFINITIONS = [
  "WAKE: a `wake` event of the store, a delivery that started a model turn (`store.ts`). A wake is counted when its time falls in the window.",
  "FIRST TURN: the earliest turn of the wake's session that carries the wake's id, the session's own turns only (a subagent's `sidechain` turns are not its window). Ties in time break by the event's id, so a re-run reads the same turn. A wake with no such turn is counted apart (`no turn`), never as a wake that wrote nothing.",
  "CACHE WRITE of a turn: `cacheWrite5m` + `cacheWrite1h`. CACHE READ: `cacheRead`. Both are the API's own `usage` for the message (MEASURED); the window action and the gap below are DERIVED, and said to be.",
  "GAP: the wake's time minus the time the session's PREVIOUS turn ended (a turn's time is its last block), so it is measured to the ORDER and not to the first turn's end; an order that arrived while that turn still ran has a negative gap and is in the shortest class. `gap up to 5 min` is inside both caches' lifetimes; `gap over 5 min, up to 1 h` is past the 5-minute one only; `gap over 1 h` is past both. A first turn with no previous turn in the store has no gap: `not derivable`.",
  "WINDOW ACTION (DERIVED, because the decision is not kept: `last-order/` holds the last order's time only): `compacted` when a compaction of the session falls after the previous turn and at or before the first turn; else `cleared` when the first turn's transcript file is not the previous turn's (a /clear starts a new file); else `kept` when both are the same file. `not derivable` when there is no previous turn or either turn has no transcript name (a store written before #3589 names none: re-ingest it).",
  "A CLASS PRINTS `not derivable`, NEVER 0, WHEN NO WAKE OF THE SEAT COULD BE PLACED IN ANY CLASS; where some could, a class with none says `0 wakes` and its figures are `-`.",
  "WHOLE WAKE: every turn of the session that carries the wake's id, summed in dollars; P50 over the wakes whose every turn is priced (the count is printed), so a wake with an unpriced turn is left out of that figure and never counted as free. Which wakes are kept and which cleared is NOT random (a window is kept when the last order was recent and the window small), so a kept wake's whole-wake figure is a reading beside a cleared one's, never an experiment.",
  "SHARE: the first turns' cache write over every cache write of the seat's own turns in the window. It pools classes on purpose (it is how much of the seat's writing is a wake's first turn) and is the only figure that does.",
  "DOLLARS: the first turns' `costUsd`, summed over the priced turns; a group with an unpriced turn is a FLOOR (marked), one with only unpriced turns is `not derivable`. P50 and P90 are nearest-rank (the value at rank ceil(p x n)), no interpolation.",
  "CACHE WRITES BY TTL: the seat's own turns in the window, `cacheWrite5m` and `cacheWrite1h` summed apart (MEASURED, the API's own `usage`). A seat with no turn in the window prints `not derivable` for both, never 0; a seat whose every write is the 1-hour kind prints `5m 0`, which is a reading and not an absence.",
  "COLD-WAKE RATE (#4055, move 3): \"the share of first requests after an order whose `cache_creation_input_tokens` exceed half the context\". Here a first request is the wake's FIRST TURN, its `cache_creation_input_tokens` are the CACHE WRITE above, and the context is input + cache read + cache write. A first request is cold when its write is MORE than half: exactly half is not. The rate is printed over every first request of the seat, per window action and per gap; a seat or class with no first request prints `not derivable`, never 0%. COLD IS NOT LAPSED: a cold first request after a `cleared` or `compacted` wake is a window the gate emptied, and only a cold one after a `kept` wake at a gap over 5 minutes is a cache that ran out.",
  `REVIEWERS (\`${REVIEWERS}\`) are every Claude-run \`reviewer-<n>\` session pooled as one class (the pooling is of seats, never of classes). A Codex reviewer's request carries no cache-write field (\`codex-turns.ts\`: 0 in every record, Codex has no write TTL), so its first-turn write is \`not derivable\`, never 0: the count of Codex requests is printed and none enters a figure. A reviewer's first wake in the store has no previous turn, so it is \`not derivable\` by definition: it is a launch, not a re-wake.`,
];

const count = (value: number | string | null) => (typeof value === "number" ? Math.round(value).toLocaleString("en-US") : (value ?? "-"));

const money = (dollars: number | typeof NOT_DERIVABLE, { floor }: MoneyOptions) => (dollars === NOT_DERIVABLE ? NOT_DERIVABLE : `${floor ? ">= " : ""}$${dollars.toFixed(COST_DECIMALS)}`);

const coldText = (cold: ColdFigures) => (typeof cold.rate === "number" ? `${cold.cold} of ${cold.wakes} cold (${(cold.rate * PERCENT).toFixed(SHARE_DECIMALS)}%)` : `cold ${NOT_DERIVABLE}`);

const reviewerLine = (codex: WakeCacheReport["codexReviewers"]) => `${REVIEWERS}: ${NOT_DERIVABLE}: no wake of a Claude-run reviewer is in the store; ${codex.requests} Codex requests of ${codex.sessions} reviewer sessions are, and a Codex request has no cache-write field`;

export function renderWakeCache(report: WakeCacheReport, extra: RenderExtra = {}) {
  const lines = ["TRACE --WAKE-CACHE (a reading at a moment: re-run it, do not quote it)", "", "DEFINITIONS", ...DEFINITIONS.map((line) => `- ${line}`), "",
    `window ${new Date(report.window.from).toISOString()} to ${new Date(report.window.to).toISOString()}: ${report.wakes} wakes of the seats below and of no other session`, ""];
  for (const seat of report.seats) lines.push(...(seat.seat === REVIEWERS && seat.wakes === 0 ? [reviewerLine(report.codexReviewers)] : seatLines(seat)), "");
  return [...lines, ...(extra.footer ?? [])].join("\n");
}

function seatLines(seat: SeatFigures) {
  const share = typeof seat.share === "number" ? `${(seat.share * PERCENT).toFixed(SHARE_DECIMALS)}%` : NOT_DERIVABLE;
  const lines = [`${seat.seat}: ${seat.wakes} wakes (${seat.wakes - seat.noTurn} with a turn, ${seat.noTurn} with no turn)${seat.seat === REVIEWERS ? `, ${seat.sessions} sessions` : ""}`,
    `  first-turn cache write ${count(seat.firstWrite)} of ${count(seat.allWrite)} written by the seat's turns in the window: share ${share}`,
    `  cache writes of the seat's turns in the window: 5m ${count(seat.writesByTtl.fiveMinute)}  1h ${count(seat.writesByTtl.oneHour)}`,
    `  cold-wake rate over all first requests (write over half the context): ${typeof seat.cold.rate === "number" ? coldText(seat.cold) : `${NOT_DERIVABLE}: the seat has no first request in the window`}`];
  for (const action of seat.actions) lines.push(...actionLines(action));
  return lines;
}

function actionLines(action: ActionFigures): string[] {
  const lines = [`  ${action.action.padEnd(14)} ${figureLine(action)}`];
  if (typeof action.wakes === "number" && action.wakes > 0) {
    const gaps = action.byGap.filter((entry) => entry.wakes !== 0);
    for (const gap of gaps) lines.push(`      ${gap.gap.padEnd(28)} ${figureLine(gap)}`);
  }
  return lines;
}

function figureLine(entry: ActionFigures["byGap"][number] | ActionFigures) {
  if (entry.wakes === NOT_DERIVABLE) return NOT_DERIVABLE;
  if (entry.wakes === 0) return "0 wakes";
  return `${entry.wakes} wakes  write p50 ${count(entry.write.p50)} p90 ${count(entry.write.p90)} total ${count(entry.write.total)}  read p50 ${count(entry.read.p50)}  ${coldText(entry.cold)}  ${money(entry.dollars, { floor: entry.floor })}  whole wake p50 ${typeof entry.wake.p50 === "number" ? money(entry.wake.p50, { floor: false }) : NOT_DERIVABLE} (${entry.wake.priced} fully priced)`;
}
