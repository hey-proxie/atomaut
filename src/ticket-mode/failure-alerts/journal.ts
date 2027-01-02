// @ts-check
/**
 * A search of one host's stored lines (HEY-582), for `atomaut ticket:journal`: lines of every level that hold a text, and whether the store has the host's lines for the whole window, so that finding nothing can be told
 * from not having looked. Asked of VictoriaLogs by the board, as `errors.ts` is.
 * @module
 */
import { ROW_PREFIX } from "../doctor-rows/row-line.ts";
import { HOST_PREFIX } from "../scope-figures/lines.ts";
import { BOARD_UNIT } from "../units-down/store.ts";
import { exactFilter, storeRows } from "./errors.ts";
import type { Reading } from "./errors.types.ts";
import type { BoardLineAsk, Bucket, Coverage, JournalAsk, JournalGap, JournalLine, JournalRead } from "./journal.types.ts";

/** The longest stretch without a line that a covered window has: the dashboard's "Last line received" turns red after it. */
export const MAX_QUIET_MS = 10 * 60_000;
export const LINES_SHOWN = 20;
export const LINE_CHARS = 300;
/** How long one search may take, all its queries together: under the 20 s the board's client waits. */
const READ_MS = 15_000;
/** The stretch a host counts as shipping for. */
const HOSTS_SINCE_MS = 24 * 60 * 60_000;
/** How the journal line of a board's doctor row starts (HEY-653). */
const DOCTOR_LINE_START = `ticket:serve: ${ROW_PREFIX}`;
/** How the journal line of a board's host scope figures starts (HEY-717). */
const FIGURES_LINE_START = `ticket:serve: ${HOST_PREFIX}`;
/** The stretch a line a board writes of itself counts for: twice the day between two writes of doctor rows, so one missed day loses nothing. */
const BOARD_LINE_HOSTS_SINCE_MS = 48 * 60 * 60_000;

/** The store has no line to judge the ask by: none of the host, or none of the unit. */
export class JournalSilenceError extends Error {
  override name = "JournalSilenceError";
}

/** `text` as a regular expression that finds it, and nothing else, anywhere in a line. PURE. */
export const literalPattern = (text: string): string => text.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`);

/** What the store at `logs` holds for `ask`, read within `readMs`. THROWS {@link JournalSilenceError} when it has no line of the host or the unit, and an Error when it does not answer. */
export async function readJournal(logs: string, ask: JournalAsk, readMs: number = READ_MS): Promise<JournalRead> {
  const { host, unit, sinceMs, untilMs } = ask;
  const reading: Reading = { logs, sinceMs, untilMs, signal: AbortSignal.timeout(readMs) };
  const buckets = await bucketsOf(reading, host);
  const ofUnit = await unitFilter(reading, host, unit);
  const found = await matchesOf(reading, `${ofUnit} _msg:~${JSON.stringify(literalPattern(ask.match))}`);
  return {
    host, match: ask.match, ...(unit !== undefined && { unit }), since: sinceMs, until: untilMs, ...found,
    first: isoOf(buckets[0]?.first ?? sinceMs), last: isoOf(buckets.at(-1)?.last ?? untilMs), gaps: gapsOf({ sinceMs, untilMs, buckets }),
  };
}

/** The first and last line of `host` in each ten minutes of `reading` that has one, oldest first. THROWS {@link JournalSilenceError} when there is none. */
async function bucketsOf(reading: Reading, host: string): Promise<Bucket[]> {
  const rows = await storeRows(reading, `${exactFilter("host", host).trim()} | stats by (_time:10m) min(_time) first, max(_time) last`);
  if (rows.length === 0) throw new JournalSilenceError(`the store holds no line from host ${host} in this window`);
  return rows.map(({ first = "", last = "" }) => ({ first: Date.parse(first), last: Date.parse(last) })).toSorted((a, b) => a.first - b.first);
}

/** The filter of `host`'s lines, of `unit` alone when named, checked against the lines of `reading`. THROWS {@link JournalSilenceError} when the named unit has none. */
async function unitFilter(reading: Reading, host: string, unit: string | undefined): Promise<string> {
  const filter = `${exactFilter("host", host).trim()}${exactFilter("unit", unit)}`;
  if (unit !== undefined && await countOf(reading, filter) === 0) throw new JournalSilenceError(`the store holds no line from unit ${unit} of host ${host} in this window`);
  return filter;
}

/** How many lines of `reading` `filter` holds, and the newest of them. */
async function matchesOf(reading: Reading, filter: string): Promise<Pick<JournalRead, "count" | "lines">> {
  const count = await countOf(reading, filter);
  const newest = await storeRows(reading, `${filter} | sort by (_time desc) | limit ${LINES_SHOWN} | fields _time, unit, _msg`);
  return { count, lines: newest.map(lineOf) };
}

/** The hosts with a line in the store at `logs` in the day before `now`, read within `readMs`. THROWS when it does not answer. */
export const readShippingHosts = (logs: string, now: number, readMs: number = READ_MS): Promise<string[]> =>
  hostsWith({ logs, sinceMs: now - HOSTS_SINCE_MS, signal: AbortSignal.timeout(readMs) }, "*");

/** The hosts whose board wrote a doctor row (HEY-653) to the store at `logs` in the two days before `now`, read within `readMs`. THROWS when it does not answer. */
export const readDoctorHosts = (logs: string, now: number, readMs: number = READ_MS): Promise<string[]> => hostsWithBoardLine({ logs, now, readMs }, DOCTOR_LINE_START);

/** The hosts whose board wrote its scope figures (HEY-717) to the store at `logs` in the two days before `now`, read within `readMs`. THROWS when it does not answer. */
export const readFigureHosts = (logs: string, now: number, readMs: number = READ_MS): Promise<string[]> => hostsWithBoardLine({ logs, now, readMs }, FIGURES_LINE_START);

/** The hosts whose board unit has a line in the store at `logs` that starts with `start` in the two days before `now`, read within `readMs`. */
const hostsWithBoardLine = ({ logs, now, readMs }: BoardLineAsk, start: string): Promise<string[]> =>
  hostsWith({ logs, sinceMs: now - BOARD_LINE_HOSTS_SINCE_MS, signal: AbortSignal.timeout(readMs) },
    `unit:=${JSON.stringify(BOARD_UNIT)} _msg:~${JSON.stringify(`^${literalPattern(start)}`)}`);

/** The hosts with a line of `reading` that `filter` holds. */
async function hostsWith(reading: Reading, filter: string): Promise<string[]> {
  const rows = await storeRows(reading, `${filter} | stats by (host) count() lines`);
  return rows.map(({ host = "" }) => host).filter((host) => host !== "");
}

/**
 * The stretches of the window from `sinceMs` to `untilMs` longer than {@link MAX_QUIET_MS} with no line of `buckets`, its two ends included. A bucket is as long as that, so no two lines of one are further apart: only what lies between buckets is measured. PURE.
 */
export function gapsOf({ sinceMs, untilMs, buckets }: Coverage): JournalGap[] {
  const ends = [sinceMs, ...buckets.map(({ last }) => last)];
  const starts = [...buckets.map(({ first }) => first), untilMs];
  const between = ends.map((from, at) => ({ from, to: starts[at] as number }));
  return between.filter(({ from, to }) => to - from > MAX_QUIET_MS).map(({ from, to }) => ({ from: isoOf(from), to: isoOf(to) }));
}

async function countOf(reading: Reading, filter: string): Promise<number> {
  const [row] = await storeRows(reading, `${filter} | stats count() n`);
  return Number(row?.n ?? 0);
}

const isoOf = (at: number): string => new Date(at).toISOString();
/** `text` cut to {@link LINE_CHARS}. A doctor row is left whole: a check is judged on the figures it ends with. PURE. */
const cut = (text: string): string => (text.length <= LINE_CHARS || text.startsWith(DOCTOR_LINE_START) ? text : `${text.slice(0, LINE_CHARS)}…`);
const lineOf = (row: Record<string, string>): JournalLine => ({ time: row["_time"] ?? "", unit: row["unit"] ?? "", text: cut(row["_msg"] ?? "") });

/** A search of `host` (and `unit`) for `match` from `since` to `until` as text: the `count`, the newest matching `lines`, the host's `first` and `last` line, and each of the `gaps`. PURE. */
export function journalText({ host, unit, match, since, until, count, lines, first, last, gaps }: JournalRead): string {
  const whose = unit === undefined ? host : `${host} ${unit}`;
  const head = `${count} matching line${count === 1 ? "" : "s"} of ${whose} for "${match}", ${isoOf(since)} to ${isoOf(until)}.`;
  const shown = lines.map((line) => `  ${line.time} ${line.unit}: ${line.text}`);
  const older = count > lines.length ? [`  (the newest ${lines.length} are shown)`] : [];
  const missing = gaps.map(({ from, to }) => `No line from ${host} between ${from} and ${to}: the window is not covered.`);
  return [head, ...shown, ...older, `First line of ${host} in the window ${first}, last ${last}.`, ...missing].join("\n");
}
