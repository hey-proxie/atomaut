/**
 * Turns a wakes reading into its report: the figures, the mean, median and daily spread, the verdict of a before and after comparison, and the text the tool prints.
 */
import type { RowReading, SessionWake, Transcript, UnreadClaims } from "./wakes-types.ts";

export const DEFINITIONS = [
  "WAKE: a delivery that starts a model turn in a session -- a transcript `user` record wrapped in `<pasted_content`. /compact, /clear, local-command echoes, the continuation summary and tool results are not wakes.",
  "SOURCE: the transcript. The wake ledger only labels a wake with its cause; a line seen in both is one wake.",
  "WHICH SESSIONS: Claude sessions. Codex reviewer rollouts carry no org session name and are their own line.",
  "ATTRIBUTION: worker-<n> by claim, until its instance ended (a wake after the merge still counts for the row, and is counted as after-merge); reviewer-<n> inside its pull request's open-to-merge window.",
  "REMAINDER: every wake delivered in the window that belongs to no merged row, with its session and reason. The standing leads are probably a large share, and silence about them would flatter the number.",
  "UNMEASURED: a row whose claimant's transcript is unreadable or absent. Never counted as zero wakes, and left out of the mean and median.",
  "STALE AT TYPING: a `blocker-cleared` or `claim-stalled` wake typed after a pull request closing the row had already opened.",
  "NO MEASURABLE CHANGE: a before/after difference inside the day-to-day spread of the before window (max - min of the daily means).",
];

export const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MIDPOINT_DIVISOR = 2;
const DECIMALS = 2;
/** a reading with more than this share of its merged rows UNMEASURED prints PARTIAL beside the mean */
const PARTIAL_SHARE = 0.1;
const PERCENT = 100;

/**
 * How a row is written wherever two trackers' rows share one table: `#7`, and `agent-org#7` beside it.
 * @param key the tracker's key, empty for the project's own
 * @param row the row's number
 */
export const rowName = (key: string, row: number) => `${key}#${row}`;

/**
 * The difference in wakes per row, called a change only when it is bigger than the day-to-day spread of the before window.
 * @param before the reading before the change
 * @param before.wakesPerRow the wakes per row, with its mean and median
 * @param before.wakesPerRow.mean the mean wakes per row, or null when unmeasured
 * @param before.bytesPerWake the bytes per wake, or null when there were none
 * @param before.daily the mean wakes per row for each day
 * @param after the reading after the change
 * @param after.wakesPerRow the wakes per row, with its mean
 * @param after.wakesPerRow.mean the mean wakes per row, or null when unmeasured
 * @param after.bytesPerWake the bytes per wake, or null when there were none
 */
export function compareReadings(before: { wakesPerRow: { mean: number | null; }; bytesPerWake: number | null; daily: { mean: number; }[]; }, after: { wakesPerRow: { mean: number | null; }; bytesPerWake: number | null; }) {
  const spreadValues = before.daily.map((day) => day.mean);
  const spread = spreadValues.length < 2 ? null : Math.max(...spreadValues) - Math.min(...spreadValues);
  if (before.wakesPerRow.mean === null || after.wakesPerRow.mean === null) return { verdict: "unmeasured", wakesDelta: null, bytesDelta: null, spread };
  const wakesDelta = after.wakesPerRow.mean - before.wakesPerRow.mean;
  const bytesDelta = before.bytesPerWake === null || after.bytesPerWake === null ? null : after.bytesPerWake - before.bytesPerWake;
  if (spread === null) return { verdict: "no spread to read it against (fewer than two days)", wakesDelta, bytesDelta, spread };
  return { verdict: Math.abs(wakesDelta) <= spread ? "no measurable change" : wakesDelta < 0 ? "improved" : "worse", wakesDelta, bytesDelta, spread };
}

const fixed = (value: number | null) => (value === null ? "n/a" : value.toFixed(DECIMALS));

type WakesReport = ReturnType<typeof report>;

export function renderReading(reading: WakesReport) {
  return [...definitionLines(), ...countLinesOf(reading), ...remainderLinesOf(reading), ...problemLinesOf(reading)].join("\n");
}

function definitionLines() {
  return ["DEFINITIONS", ...DEFINITIONS.map((line) => `- ${line}`), ""];
}

function countLinesOf(reading: WakesReport) {
  const iso = (ms: number) => new Date(ms).toISOString();
  return [
    `window by merge time: ${iso(reading.window.from)} .. ${iso(reading.window.to)}`,
    `merged rows: ${reading.mergedRows} (measured ${reading.measuredRows} of ${reading.mergedRows}, UNMEASURED ${reading.unmeasured.length} = ${Math.round(reading.unmeasuredShare * PERCENT)}%)`,
    `wakes attributed: ${reading.attributedWakes}; wakes per merged row: mean ${fixed(reading.wakesPerRow.mean)}${reading.partial ? ` PARTIAL (measured ${reading.measuredRows} of ${reading.mergedRows} rows: not the org's mean)` : ""}, median ${fixed(reading.wakesPerRow.median)}`,
    `wakes after the row's last pull request opened: ${reading.afterOpened}; after it merged: ${reading.afterMerged}; stale at typing: ${reading.stale}`,
    `bytes per wake: ${fixed(reading.bytesPerWake)}; compactions seen: ${reading.compactions}`,
    `daily mean wakes per row: ${reading.daily.map((day) => `${day.day}=${fixed(day.mean)} (n=${day.rows})`).join(", ") || "none"}`,
    `causes: ${JSON.stringify(reading.byCause)}`,
  ];
}

function remainderLinesOf(reading: WakesReport) {
  return [
    `REMAINDER (no merged row): ${reading.remainder.total} wakes; by session ${JSON.stringify(reading.remainder.bySession)}; by reason ${JSON.stringify(reading.remainder.byReason)}`,
    `ledger lines with no transcript wake: ${reading.ledgerOnly}; Codex reviewer rollouts (own line, not folded in): ${reading.codexRollouts ?? "not read"}`,
  ];
}

function problemLinesOf(reading: WakesReport) {
  const lines: string[] = Array.from(reading.unmeasured, (entry) => `UNMEASURED row ${rowName(entry.key ?? "", entry.row)}: ${entry.reason}`);
  for (const entry of reading.unreadClaims ?? []) lines.push(`UNREAD claim records of tracker ${entry.tracker}: ${entry.reason}`);
  if (reading.unreadInstances) lines.push(`UNREADABLE spare-cycles lines: ${reading.unreadInstances} skipped, not read as instances`);
  for (const entry of reading.unreadableTranscripts) lines.push(`UNREADABLE transcript ${entry.file} (${entry.session ?? "session unknown"}): ${entry.reason}`);
  return lines;
}

type ReportInput = {
  window: { from: number; to: number; };
  readings: RowReading[];
  remainder: { wake: SessionWake; reason: string; }[];
  transcripts: Transcript[];
  bySession: { ledgerOnly: number; };
  codexRollouts: number | null;
  unreadClaims: UnreadClaims[];
  unreadInstances: number;
};

/**
 * Present only when a claim record or a spare-cycles line could not be read, so a reading in which everything was read is the one it always was.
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
 * @param input.codexRollouts the Codex reviewer rollouts, or null when not read
 * @param input.unreadClaims the trackers whose claim records could not be read
 * @param input.unreadInstances the spare-cycles lines skipped
 */
export function report(input: ReportInput) {
  const measured = input.readings.filter((reading) => reading.measured);
  return {
    window: input.window,
    rows: input.readings.sort((a, b) => a.row - b.row || (a.key ?? "").localeCompare(b.key ?? "")),
    ...coverageOf(input, measured),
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
    unmeasured: input.readings.filter((reading) => !reading.measured).map((reading) => ({ row: reading.row, ...(reading.key ? { key: reading.key } : {}), reason: reading.unmeasured })),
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
    codexRollouts: input.codexRollouts,
    ...(input.unreadClaims.length > 0 ? { unreadClaims: input.unreadClaims } : {}),
    ...(input.unreadInstances > 0 ? { unreadInstances: input.unreadInstances } : {}),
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
  const sorted = [...values].sort((a, b) => a - b);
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
export function dailyMeans(measured: RowReading[]): { day: string; rows: number; mean: number; }[] {
  const days: Map<string, number[]> = new Map();
  for (const reading of measured) {
    const day = new Date(Math.floor(reading.mergedAt / MS_PER_DAY) * MS_PER_DAY).toISOString().slice(0, "YYYY-MM-DD".length);
    days.set(day, [...(days.get(day) ?? []), reading.wakes]);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, values]) => ({ day, rows: values.length, mean: (mean(values) as number) }));
}

