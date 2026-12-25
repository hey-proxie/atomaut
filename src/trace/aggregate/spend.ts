/** The week's spend as the report counts it: each turn's dollars and tokens by where it is placed, on a row, on an unplaced pull request, as a standing seat's overhead, or unmeasured. */
import type { TraceEvent } from "../store.ts";
import { UNPRICED_LISTED } from "./constants.ts";
import { isStanding } from "./pull-keys.ts";
import { emptyTally, inputSide, withTurn } from "./tallies.ts";
import type { Tally, TrackerClass } from "./index.types.ts";
import type { Placed } from "./turn-index.types.ts";
import type { StandingSeatTally } from "./spend.types.ts";

/**
 * `unreadable` is the transcripts the ingest could not read: no turn of theirs is in the store, so they are listed, not folded in.
 * @param spend the week's spend, as `spendOf` builds it
 * @param unreadable the transcripts the ingest could not read
 */
export function spendFigures(spend: ReturnType<typeof spendOf>, unreadable: string[]) {
  return {
    turns: spend.all.turns, dollars: spend.all.dollars, unpriced: spend.all.unpriced, tokens: spend.all.tokens,
    byTracker: spend.byTracker,
    overhead: overheadFigures(spend),
    unmeasured: { ...spend.unmeasured, unreadableTranscripts: unreadable },
    unplaced: spend.unplaced,
    ...codexFigures(spend),
    unpricedModels: [...spend.unpricedModels].toSorted(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, UNPRICED_LISTED),
    cacheRead: { share: spend.input.side > 0 ? spend.input.cacheRead / spend.input.side : null, cacheRead: spend.input.cacheRead, inputSide: spend.input.side },
  };
}

export function spendOf(turns: Placed[], trackerOf: Map<number, TrackerClass>) {
  const spend = emptySpend();
  for (const entry of turns) addSpend(spend, entry, trackerOf);
  return spend;
}

/**
 * The empty figures of a week's spend. Standing seats are inside overhead and are never split by a ratio.
 * Codex turns of a model with no sourced rate are in no dollar figure, so they are counted on their own line. Priced Codex turns are inside the dollar totals and shown again on a line of their own, so the Claude part can be read off.
 */
function emptySpend() {
  return {
    all: emptyTally(), rowed: emptyTally(), unplaced: emptyTally(), unmeasured: emptyTally(), overhead: emptyTally(),
    byTracker: ({ product: emptyTally(), org: emptyTally(), unclassified: emptyTally() } as Record<TrackerClass, Tally>),
    standingSeats: emptyTally(),
    otherOverhead: emptyTally(),
    standing: new Map<string, StandingSeatTally>(), input: { cacheRead: 0, side: 0 }, unpricedModels: new Map<string, number>(),
    unpricedCodex: emptyTally(),
    pricedCodex: emptyTally(),
  };
}

function addSpend(accumulator: ReturnType<typeof emptySpend>, entry: Placed, trackerOf: Map<number, TrackerClass>) {
  addToTotals(accumulator, entry, trackerOf);
  addToSeats(accumulator, entry);
  addToPricing(accumulator, entry.turn);
}

function addToTotals(accumulator: ReturnType<typeof emptySpend>, { turn, kind, rows = [] }: Placed, trackerOf: Map<number, TrackerClass>) {
  accumulator.all = withTurn(accumulator.all, turn);
  accumulator[kind] = withTurn(accumulator[kind], turn);
  if (kind !== "rowed") return;
  const tracker = classOfRows(rows, trackerOf);
  accumulator.byTracker[tracker] = withTurn(accumulator.byTracker[tracker], turn);
}

function addToSeats(accumulator: ReturnType<typeof emptySpend>, { turn, kind }: Placed) {
  if (kind === "overhead" && isStanding(turn.session)) accumulator.standingSeats = withTurn(accumulator.standingSeats, turn);
  else if (kind === "overhead") accumulator.otherOverhead = withTurn(accumulator.otherOverhead, turn);
  const standingSeat = kind === "overhead" || (kind === "rowed" && isStanding(turn.session));
  if (!standingSeat) return;
  const own = accumulator.standing.get(turn.session) ?? { ...emptyTally(), onRows: emptyTally() };
  accumulator.standing.set(turn.session, kind === "overhead" ? withTurn(own, turn) : { ...own, onRows: withTurn(own.onRows, turn) });
}

function addToPricing(accumulator: ReturnType<typeof emptySpend>, turn: TraceEvent) {
  if (typeof turn.costUsd !== "number") accumulator.unpricedModels.set(String(turn.model), (accumulator.unpricedModels.get(String(turn.model)) ?? 0) + 1);
  if (turn.harness === "codex" && typeof turn.costUsd === "number") accumulator.pricedCodex = withTurn(accumulator.pricedCodex, turn);
  else if (turn.harness === "codex") accumulator.unpricedCodex = withTurn(accumulator.unpricedCodex, turn);
  if (!turn.tokens) return;
  accumulator.input.cacheRead += turn.tokens.cacheRead;
  accumulator.input.side += inputSide(turn.tokens);
}

/**
 * The one tracker of a turn's rows, or `unclassified` when they are of both (or a row's Region is not read).
 * @param rows the rows the turn names
 * @param trackerOf each merged row's tracker
 */
function classOfRows(rows: number[], trackerOf: Map<number, TrackerClass>): TrackerClass {
  const classes = new Set(rows.map((row) => trackerOf.get(row) ?? "unclassified"));
  return classes.size === 1 ? [...classes][0] : "unclassified";
}

function overheadFigures(spend: ReturnType<typeof spendOf>) {
  const standing = [...spend.standing].filter(([, own]) => own.turns > 0).toSorted(([a], [b]) => a.localeCompare(b));
  return { ...spend.overhead, share: shareOf(spend.overhead, spend.all), standingSeats: spend.standingSeats, otherNoRow: spend.otherOverhead, bySession: standing.map(([session, own]) => ({ session, ...own, onRows: own.onRows })) };
}

function codexFigures(spend: ReturnType<typeof spendOf>) {
  return {
    unpricedCodex: { turns: spend.unpricedCodex.turns, tokens: spend.unpricedCodex.tokens },
    pricedCodex: { turns: spend.pricedCodex.turns, tokens: spend.pricedCodex.tokens, dollars: spend.pricedCodex.dollars },
  };
}

function shareOf(part: Tally, whole: Tally) {
  return { dollars: whole.dollars > 0 ? part.dollars / whole.dollars : null, tokens: whole.tokens > 0 ? part.tokens / whole.tokens : null };
}
