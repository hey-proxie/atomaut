import { NOT_DERIVABLE } from "../aggregate/constants.ts";
import { nearestRank } from "../aggregate/tallies.ts";
export { NOT_DERIVABLE } from "../aggregate/constants.ts";
import type { TraceEvent } from "../store.ts";
import type { ActionFiguresOptions, ColdFigures, FirstTurn, SeatReportOptions, SeatWakes, SeatWakesOptions, TokenCounts, WakeCacheOptions, WakeTurns, WindowActionOptions,WritesByTtl } from "./wake-cache.types.ts";
import { REVIEWERS, seatOf,STANDING_SEATS } from "./wake-cache/seats.ts";

const MS_PER_MINUTE = 60_000;

const MINUTES_IN_HOUR = 60;

const SHORT_CACHE_MINUTES = 5;

/** The 5-minute cache's lifetime and the 1-hour cache's. Every transcript read so far writes the 1-hour kind (`store.ts`, COST), so the second is the one that decides, and the first is the gap below which no cache could have lapsed. */
export const SHORT_CACHE_MS = SHORT_CACHE_MINUTES * MS_PER_MINUTE;

export const LONG_CACHE_MS = MINUTES_IN_HOUR * MS_PER_MINUTE;

const MEDIAN = 50;

const NINETIETH = 90;

/** A write is cold when it is MORE than half the context: `write > (input + read + write) / 2`, held as `2 x write > context` so an exact half is never rounded into the cold class. */
const HALF = 2;

export const ACTION = Object.freeze({ KEPT: "kept", COMPACTED: "compacted", CLEARED: "cleared", UNKNOWN: NOT_DERIVABLE });

export const GAP = Object.freeze({ SHORT: "gap up to 5 min", LONG: "gap over 5 min, up to 1 h", LAPSED: "gap over 1 h", UNKNOWN: NOT_DERIVABLE });

/** Print order: the three derivable classes first, the one with no derivation last. */
const ACTIONS = [ACTION.KEPT, ACTION.COMPACTED, ACTION.CLEARED, ACTION.UNKNOWN];

const GAPS = [GAP.SHORT, GAP.LONG, GAP.LAPSED, GAP.UNKNOWN];

export const writeOf = (turn: TraceEvent) => (turn.tokens?.cacheWrite5m ?? 0) + (turn.tokens?.cacheWrite1h ?? 0);

/**
 * The one order every pick in this file uses, so a tie breaks the same way twice.
 * @param a the first event
 * @param b the second event
 */
const inTimeOrder = (a: TraceEvent, b: TraceEvent) => a.at - b.at || (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0));

/**
 * Returns whether the write is MORE than half of input + read + write
 * @param request the request's tokens: uncached input, cache read and cache write
 * @param request.input the uncached input tokens
 * @param request.read the cache read tokens
 * @param request.write the cache write tokens
 */
export const isCold = ({ input, read, write }: TokenCounts): boolean => HALF * write > input + read + write;

/**
 * THE REPORT. `events` is every turn, wake and compaction of the store (a previous turn before the window is still the previous turn); `window` is the wakes it counts.
 * Grouping by window action and by gap tells apart the two candidate causes of a cold re-wake: the window was emptied, or the cache's lifetime lapsed between wakes.
 * @param input the store's events and the time window whose wakes are counted
 * @param input.events the store's turns, wakes and compactions, of any time
 * @param input.window the time window whose wakes are counted
 */
export function wakeCache({ events, window }: WakeCacheOptions) {
  const turns = bySession(events, "turn");
  const compactions = bySession(events, "compaction");
  const wakes = events.filter((event) => event.kind === "wake" && event.at >= window.from && event.at <= window.to).toSorted(inTimeOrder);
  const seats = [...STANDING_SEATS, REVIEWERS].map((seat) => {
    const sessions = [...new Set(wakes.map((wake) => wake.session))].filter((session) => seatOf(session) === seat).toSorted(inOrderText);
    return seatReport({ seat, sessions, wakes: wakes.filter((wake) => sessions.includes(wake.session)), turns, compactions, window });
  });
  const codex = events.filter((event) => event.kind === "turn" && event.harness === "codex" && seatOf(event.session) === REVIEWERS && event.at >= window.from && event.at <= window.to);
  return { window, wakes: seats.reduce((sum, seat) => sum + seat.wakes, 0), seats, codexReviewers: { requests: codex.length, sessions: new Set(codex.map((event) => event.session)).size } };
}

/**
 * Plain code-unit order of two session names.
 * @param a the first session name
 * @param b the second session name
 */
const inOrderText = (a: string, b: string) => (a < b ? -1 : (a > b ? 1 : 0));

/**
 * Returns the events of one kind by session, each list in time order
 * @param events the store's events, in any order
 * @param kind the kind of event to keep
 */
function bySession(events: TraceEvent[], kind: TraceEvent["kind"]): Map<string, TraceEvent[]> {
  const sessions: Map<string, TraceEvent[]> = new Map();
  const kept = events.filter((candidate) => candidate.kind === kind && candidate.sidechain !== true && candidate.harness !== "codex").toSorted(inTimeOrder);
  for (const event of kept) {
    sessions.set(event.session, [...(sessions.get(event.session) ?? []), event]);
  }
  return sessions;
}

function seatReport({ seat, sessions, wakes, turns, compactions, window }: SeatReportOptions) {
  const { firstTurns, noTurn } = readSeatWakes({ sessions, wakes, turns, compactions });
  const own = sessions.flatMap((session) => turns.get(session) ?? []).filter((turn) => turn.at >= window.from && turn.at <= window.to);
  const written = own.reduce((sum, turn) => sum + writeOf(turn), 0);
  const first = firstTurns.reduce((sum, turn) => sum + turn.write, 0);
  const placed = firstTurns.length === 0 || firstTurns.some((turn) => turn.action !== ACTION.UNKNOWN);
  return {
    seat, sessions: sessions.length, wakes: firstTurns.length + noTurn, noTurn, firstWrite: first, allWrite: written, share: written === 0 ? NOT_DERIVABLE : first / written,
    writesByTtl: writesByTtl(own), cold: coldFigures(firstTurns),
    actions: ACTIONS.map((action) => actionFigures({ action, firstTurns, placed })),
  };
}

/**
 * Returns the cold first requests, and their share: `not derivable` with no first request, never 0
 * @param firstTurns the first turns of one group of wakes, one per wake
 */
function coldFigures(firstTurns: FirstTurn[]): ColdFigures {
  const cold = firstTurns.filter((turn) => turn.cold).length;
  return { wakes: firstTurns.length, cold, rate: firstTurns.length === 0 ? NOT_DERIVABLE : cold / firstTurns.length };
}

function readSeatWakes({ sessions, wakes, turns, compactions }: SeatWakesOptions): SeatWakes {
  const firstTurns: FirstTurn[] = [];
  let noTurn = 0;
  for (const session of sessions) {
    noTurn += readSessionWakes({ session, wakes, firsts: firstTurnsOf(turns.get(session) ?? []), compactions: compactions.get(session) ?? [], firstTurns });
  }
  return { firstTurns, noTurn };
}

function readSessionWakes({ session, wakes, firsts, compactions, firstTurns }: { session: string; wakes: TraceEvent[]; firsts: ReturnType<typeof firstTurnsOf>; compactions: TraceEvent[]; firstTurns: FirstTurn[] }): number {
  let noTurn = 0;
  const mine = wakes.filter((candidate) => candidate.session === session);
  for (const wake of mine) {
    const read = readWake({ wake, firsts, compactions });
    if (read === null) noTurn += 1;
    else firstTurns.push(read);
  }
  return noTurn;
}

/**
 * One window action's wakes: its figures, and the same figures by gap. `placed` is whether ANY wake of the seat could be classed, which decides between `0 wakes` and `not derivable`.
 * @param options the window action, the seat's first turns and whether any wake was placed
 * @param options.action the window action these figures are for
 * @param options.firstTurns the seat's first turns, one per wake
 * @param options.placed whether ANY wake of the seat could be classed
 */
function actionFigures({ action, firstTurns, placed }: ActionFiguresOptions) {
  const own = firstTurns.filter((turn) => turn.action === action);
  const gapsPlaced = firstTurns.length === 0 || firstTurns.some((turn) => turn.gap !== GAP.UNKNOWN);
  return {
    action, wakes: placed || action === ACTION.UNKNOWN ? own.length : NOT_DERIVABLE, ...figures(own),
    byGap: GAPS.map((gap) => ({ gap, wakes: gapsPlaced || gap === GAP.UNKNOWN ? own.filter((turn) => turn.gap === gap).length : NOT_DERIVABLE, ...figures(own.filter((turn) => turn.gap === gap)) })),
  };
}

function figures(firstTurns: FirstTurn[]): { write: { p50: number | null; p90: number | null; total: number; }; read: { p50: number | null; }; cold: ReturnType<typeof coldFigures>; dollars: number | typeof NOT_DERIVABLE; floor: boolean; wake: { p50: number | typeof NOT_DERIVABLE; priced: number; }; } {
  const writes = firstTurns.map((turn) => turn.write);
  const priced = firstTurns.filter((turn) => turn.costUsd !== null);
  const wholeWakes = firstTurns.flatMap((turn) => (turn.wakeDollars === null ? [] : [turn.wakeDollars]));
  return {
    write: { p50: nearestRank(writes, MEDIAN), p90: nearestRank(writes, NINETIETH), total: writes.reduce((sum, value) => sum + value, 0) },
    read: { p50: nearestRank(firstTurns.map((turn) => turn.read), MEDIAN) },
    cold: coldFigures(firstTurns),
    dollars: priced.length === 0 ? NOT_DERIVABLE : priced.reduce((sum, turn) => sum + (turn.costUsd ?? 0), 0), floor: priced.length < firstTurns.length,
    wake: { p50: nearestRank(wholeWakes, MEDIAN) ?? NOT_DERIVABLE, priced: wholeWakes.length },
  };
}

/**
 * Writes of the seat's own turns in the window, by TTL.
 * @param turns the seat's own turns in the window
 */
function writesByTtl(turns: TraceEvent[]): WritesByTtl {
  if (turns.length === 0) return { fiveMinute: NOT_DERIVABLE, oneHour: NOT_DERIVABLE };
  const total = (field: "cacheWrite5m" | "cacheWrite1h") => turns.reduce((sum, turn) => sum + (turn.tokens?.[field] ?? 0), 0);
  return { fiveMinute: total("cacheWrite5m"), oneHour: total("cacheWrite1h") };
}

/**
 * Each wake id's turns in order, the first of them with the turn before it.
 * @param turns one session's own turns, sorted
 */
function firstTurnsOf(turns: TraceEvent[]): Map<string, WakeTurns> {
  const firsts: Map<string, WakeTurns> = new Map();
  for (const [index, turn] of turns.entries()) addFirstTurn(firsts, turn, turns[index - 1] ?? null);
  return firsts;
}

/**
 * Adds one turn to its wake's list, or starts the list with it.
 * @param firsts the lists of turns, by wake id
 * @param turn the turn to add, which answers a wake when it has one
 * @param previous the turn before it in its session, or null for the first
 */
function addFirstTurn(firsts: Map<string, WakeTurns>, turn: TraceEvent, previous: TraceEvent | null): void {
  if (!turn.wakeId) return;
  const known = firsts.get(turn.wakeId);
  if (known) known.turns.push(turn);
  else firsts.set(turn.wakeId, { first: turn, previous, turns: [turn] });
}

/**
 * Returns null for a wake with no turn
 * @param args the wake, its session's turns by wake id, and the session's compactions
 * @param args.wake the wake event
 * @param args.firsts the session's turns grouped by wake id
 * @param args.compactions the session's compaction events
 */
function readWake({ wake, firsts, compactions }: { wake: TraceEvent; firsts: ReturnType<typeof firstTurnsOf>; compactions: TraceEvent[]; }): FirstTurn | null {
  const found = firsts.get(wake.id);
  if (!found) return null;
  const { first, previous, turns } = found;
  const gapMs = previous === null ? null : wake.at - previous.at;
  const request = { input: first.tokens?.input ?? 0, read: first.tokens?.cacheRead ?? 0, write: writeOf(first) };
  return {
    session: wake.session, wakeId: wake.id, at: wake.at, action: windowAction({ previous, first, compactions }), gap: gapClass(gapMs), gapMs,
    ...request, cold: isCold(request), costUsd: first.costUsd ?? null,
    wakeDollars: turns.some((turn) => (turn.costUsd ?? null) === null) ? null : turns.reduce((sum, turn) => sum + (turn.costUsd ?? 0), 0),
  };
}

export function gapClass(gapMs: number | null) {
  if (gapMs === null) return GAP.UNKNOWN;
  if (gapMs <= SHORT_CACHE_MS) return GAP.SHORT;
  return gapMs <= LONG_CACHE_MS ? GAP.LONG : GAP.LAPSED;
}

/**
 * The decision is not kept (`last-order/` holds only the last order's time), so the window action is derived: a `/clear` starts a new transcript file, and a compaction is its own event in the store.
 * @param args the turn before the wake's first turn, the first turn and the session's compactions
 * @param args.previous the session's turn before the first turn, or null
 * @param args.first the wake's first turn
 * @param args.compactions the session's compaction events
 */
export function windowAction({ previous, first, compactions }: WindowActionOptions) {
  if (previous === null) return ACTION.UNKNOWN;
  if (compactions.some((event) => event.at > previous.at && event.at <= first.at)) return ACTION.COMPACTED;
  if (!previous.transcript || !first.transcript) return ACTION.UNKNOWN;
  return previous.transcript === first.transcript ? ACTION.KEPT : ACTION.CLEARED;
}
