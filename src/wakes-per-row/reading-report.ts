/**
 * Turns a wakes reading into its report: the figures, and the mean, median and daily spread.
 */
import type { RowReading } from "./index.types.ts";
import type { DailyMean, ReportInput } from "./reading-report.types.ts";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MIDPOINT_DIVISOR = 2;
/** a reading with more than this share of its merged rows UNMEASURED prints PARTIAL beside the mean */
const PARTIAL_SHARE = 0.1;

/**
 * How a row is written wherever two trackers' rows share one table: `#7`, and `agent-org#7` beside it.
 * @param key the tracker's key, empty for the project's own
 * @param row the row's number
 */
export const rowName = (key: string, row: number) => `${key}#${row}`;

/**
 * The figures of a window's readings.
 * The share of merged rows the mean is silent about: above PARTIAL_SHARE the mean is a mean of part of the population and must say so.
 * @param input the readings and the reads behind them
 * @param input.window the window, by merge time
 * @param input.window.from the window's start, in milliseconds
 * @param input.window.to the window's end, in milliseconds
 * @param input.readings the reading of each merged row
 * @param input.remainder the wakes that belong to no merged row
 * @param input.transcripts the transcripts read
 * @param input.bySession the ledger-only count
 * @param input.bySession.ledgerOnly the ledger lines with no transcript wake
 */
export function report(input: ReportInput) {
  const readings = input.readings.toSorted((a, b) => a.row - b.row || (a.key ?? "").localeCompare(b.key ?? ""));
  const measured = readings.filter((reading) => reading.measured);
  return {
    window: input.window,
    rows: readings,
    ...coverageOf({ ...input, readings }, measured),
    ...wakeTotalsOf(measured),
    ...sourcesOf(input),
  };
}

function coverageOf(input: ReportInput, measured: RowReading[]) {
  return {
    mergedRows: input.readings.length,
    measuredRows: measured.length,
    unmeasuredShare: input.readings.length === 0 ? 0 : (input.readings.length - measured.length) / input.readings.length,
    partial: input.readings.length > 0 && (input.readings.length - measured.length) / input.readings.length > PARTIAL_SHARE,
    unmeasured: input.readings.filter((reading) => !reading.measured).map((reading) => ({ row: reading.row, ...(reading.key && { key: reading.key }), reason: reading.unmeasured })),
  };
}

function wakeTotalsOf(measured: RowReading[]) {
  const wakes = measured.map((reading) => reading.wakes);
  const totalWakes = wakes.reduce((sum, value) => sum + value, 0);
  return {
    attributedWakes: totalWakes,
    wakesPerRow: { mean: mean(wakes), median: median(wakes) },
    ...timingOf(measured),
    ...bytesAndCausesOf(measured, totalWakes),
  };
}

function timingOf(measured: RowReading[]) {
  return {
    afterOpened: measured.reduce((sum, reading) => sum + reading.afterOpened, 0),
    afterMerged: measured.reduce((sum, reading) => sum + reading.afterMerged, 0),
    stale: measured.reduce((sum, reading) => sum + reading.stale, 0),
  };
}

function bytesAndCausesOf(measured: RowReading[], totalWakes: number) {
  const totalBytes = measured.reduce((sum, reading) => sum + reading.bytes, 0);
  return {
    bytesPerWake: totalWakes === 0 ? null : totalBytes / totalWakes,
    daily: dailyMeans(measured),
    byCause: tally(measured.flatMap((reading) => Object.entries(reading.causes).flatMap(([cause, count]) => Array.from({ length: count }, () => cause)))),
  };
}

function sourcesOf(input: ReportInput) {
  return {
    ...remainderOf(input.remainder),
    ledgerOnly: input.bySession.ledgerOnly,
    unreadableTranscripts: input.transcripts.filter((transcript) => !transcript.ok).map((transcript) => ({ file: transcript.file, session: transcript.session, reason: transcript.ok ? "" : transcript.reason })),
    compactions: input.transcripts.reduce((sum, transcript) => sum + (transcript.ok ? transcript.compactions : 0), 0),
  };
}

function remainderOf(remainder: ReportInput["remainder"]) {
  return {
    remainder: {
      total: remainder.length,
      bySession: tally(remainder.map((entry) => entry.wake.session)),
      byReason: tally(remainder.map((entry) => entry.reason)),
    },
  };
}

export function median(values: number[]) {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / MIDPOINT_DIVISOR);
  return sorted.length % MIDPOINT_DIVISOR ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / MIDPOINT_DIVISOR;
}

function tally(items: string[]) {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item] = (counts[item] ?? 0) + 1;
  return counts;
}

export function mean(values: number[]) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Mean wakes per row for each UTC day by merge time: the day-to-day spread a before/after difference is read against.
 * @param measured the readings of the measured rows
 */
export function dailyMeans(measured: Pick<RowReading, "mergedAt" | "wakes">[]): DailyMean[] {
  const days: Map<string, number[]> = new Map();
  for (const reading of measured) {
    const day = new Date(Math.floor(reading.mergedAt / MS_PER_DAY) * MS_PER_DAY).toISOString().slice(0, "YYYY-MM-DD".length);
    days.set(day, [...(days.get(day) ?? []), reading.wakes]);
  }
  return [...days].toSorted(([a], [b]) => a.localeCompare(b)).map(([day, values]) => ({ day, rows: values.length, mean: (mean(values) as number) }));
}
