/**
 * The span record (HEY-48): for one check, each stretch of time a condition held (a span), and the times the board was watching (its coverage). PURE.
 *
 * A note the board draws, such as "has no run on the board", is built each time it is drawn and kept nowhere, so how long it stood cannot be read afterwards. `file.ts` keeps this record, `checks.ts` says what each check
 * records, and `atomaut doctor` decides a check from it (`doctor-spans.ts`) with no board key.
 */
import type { Breach, Gap, Holding, Interval, OpenSpan, Reading, Span, SpanRecord, SpanTimes, UndecidedInput, Verdict } from "./record.types.ts";

export type { Holding, SpanRecord } from "./record.types.ts";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** The days a record is kept, as `wait-days/record.ts` keeps its days. */
export const DAYS_KEPT = 35;

/** The days a verdict looks back over. */
export const WINDOW_DAYS = 7;

/** The longest time between two readings that still counts as the board watching: the watchdog's `NO_FILL_MS`. A board with no completed pass for longer is not watching. */
export const GAP_MS = 5 * MINUTE_MS;

/** A record that begins at `at`, holding nothing. PURE. */
export const emptySpanRecord = (at: number): SpanRecord => ({ since: at, covered: [], open: {}, spans: [] });

/** How long `span` lasted at `now`: an open one is counted to `now`. PURE. */
export const spanLength = (span: SpanTimes, now: number): number => Math.max(0, (span.until ?? now) - span.since);

/**
 * The `record` with `reading` folded in: the board was watching; each one `holding` that is not open opens (at its own `since` when it gives one and it is not after `at`, else at `at`); one that is open stays open with its
 * start, across a gap too; an open one no longer held closes at `at`, and is kept when it lasted `keepFromMs` or more. What is older than {@link DAYS_KEPT} days is dropped. Returns `record` itself when nothing but the end
 * of the current interval would change within the same minute, so that a pass writes at most once a minute. PURE.
 */
export function observe(record: SpanRecord, reading: Reading): SpanRecord {
  const now = new Map(reading.holding.map((each) => [each.id, each]));
  const open = openAfter(record.open, now, reading.at);
  const closed = closedBy(record.open, now, reading);
  if (closed.length === 0 && isSameOpen(record.open, open) && isSameMinute(record.covered.at(-1), reading.at)) return record;
  const oldest = reading.at - DAYS_KEPT * DAY_MS;
  const covered = coveredAfter(record.covered, reading.at).filter(({ to }) => to >= oldest);
  return { since: record.since, covered, open, spans: [...record.spans, ...closed].filter(({ until }) => until >= oldest) };
}

/** The open spans once the reading at `at` holds `now`: a new one opens, one still held keeps its start, as `before` has it, and takes the newest label and reading. PURE. */
function openAfter(before: SpanRecord["open"], now: ReadonlyMap<string, Holding>, at: number): SpanRecord["open"] {
  return Object.fromEntries(now.values().map((each): [string, OpenSpan] => {
    const since = before[each.id]?.since ?? Math.min(each.since ?? at, at);
    return [each.id, { id: each.id, label: each.label, since, seen: at }];
  }));
}

/** The spans of `before` that the reading of `now` no longer holds, closed at the time `at` of the reading, and the ones that lasted `keepFromMs` or more. PURE. */
function closedBy(before: SpanRecord["open"], now: ReadonlyMap<string, Holding>, { at, keepFromMs }: Reading): Span[] {
  return Object.values(before).filter(({ id }) => !now.has(id)).map((each): Span => ({ id: each.id, label: each.label, since: each.since, until: lastWatched(each, at) })).filter((span) => span.until - span.since >= keepFromMs);
}

/** When the open `span` is last known to have held at the reading at `at`: `at` itself, or, when the board was not watching for longer than {@link GAP_MS} before it, the reading it last saw the span at. PURE. */
const lastWatched = (span: OpenSpan, at: number): number => (at - span.seen > GAP_MS ? span.seen : at);

/** The coverage once a reading at `at` is added to `covered`: the last interval is extended when the gap is at most {@link GAP_MS}, and a new one begins otherwise. PURE. */
function coveredAfter(covered: readonly Interval[], at: number): Interval[] {
  const last = covered.at(-1);
  if (last === undefined || at - last.to > GAP_MS) return [...covered, { from: at, to: at }];
  return [...covered.slice(0, -1), { from: last.from, to: Math.max(last.to, at) }];
}

/** Whether the reading at `at` falls in the same minute as the end of `last`, which is covered up to there. PURE. */
const isSameMinute = (last: Interval | undefined, at: number): boolean =>
  last !== undefined && at >= last.to && at - last.to <= GAP_MS && Math.floor(at / MINUTE_MS) === Math.floor(last.to / MINUTE_MS);

/** Whether `next` holds the same open spans as `before`, with the same labels and starts: the reading time of each is not compared, so that a minute's readings write once. PURE. */
function isSameOpen(before: SpanRecord["open"], next: SpanRecord["open"]): boolean {
  const ids = Object.keys(next);
  return ids.length === Object.keys(before).length && ids.every((id) => before[id]?.label === next[id].label && before[id]?.since === next[id].since);
}

/**
 * The verdict for the window of {@link WINDOW_DAYS} days ending at `now`, against `limitMs`: `fail` when a span of `record` that intersects it is longer (an open one counted to `now`), and a breach seen is a fail even
 * when the record is short. Otherwise `undecided` when the record began less than a window ago, or one gap in the coverage is longer than the limit, since a breach could hide in it. Otherwise `pass`. PURE.
 */
export function verdict(record: SpanRecord, now: number, limitMs: number): Verdict {
  const from = now - WINDOW_DAYS * DAY_MS;
  const spans = inWindow(record, from, now).toSorted(longestFirst);
  const [longest] = spans;
  if (longest !== undefined && longest.length > limitMs) return { kind: "fail", breach: longest, count: spans.length };
  const gaps = gapsIn(record, from, now);
  const longestGap = longestGapOf(gaps);
  const isHidesBreach = longestGap !== null && longestGap.ms > limitMs;
  if (isHidesBreach || record.since > from) return undecided(record, { now, gaps, longestGap, count: spans.length });
  return { kind: "pass", count: spans.length, longest: longest ?? null, began: record.since };
}

/** The longest of `gaps`, the first of those that tie; null for none. PURE. */
function longestGapOf(gaps: readonly Gap[]): Gap | null {
  let longest: Gap | null = null;
  for (const gap of gaps) {
    if (longest === null || gap.ms > longest.ms) longest = gap;
  }
  return longest;
}

/** The undecided verdict of `record`: how many days it covers at the `now` of `found`, the time down (the sum of its `gaps`), its `longestGap` and the `count` of spans read. PURE. */
function undecided(record: SpanRecord, found: UndecidedInput): Verdict {
  const coveredDays = Math.min(WINDOW_DAYS, Math.max(0, Math.floor((found.now - record.since) / DAY_MS)));
  return { kind: "undecided", began: record.since, coveredDays, downMs: found.gaps.reduce((sum, gap) => sum + gap.ms, 0), longestGap: found.longestGap, count: found.count };
}

/** Each span of `record` that intersects the window that begins at `from` and ends at `now`, open ones counted to `now` while the board is watching, and to their last reading when it is not. PURE. */
function inWindow(record: SpanRecord, from: number, now: number): Breach[] {
  const ended = record.spans.filter(({ until }) => until > from).map((span) => ({ ...span, open: false }));
  const open = Object.values(record.open).map((span) => ({ ...span, until: lastWatched(span, now), open: true }));
  return [...ended, ...open].map((span) => ({ id: span.id, label: span.label, since: span.since, length: spanLength(span, now), open: span.open }));
}

/** Orders `a` before `b` when it is longer, and the earlier first among equals. PURE. */
const longestFirst = (a: Breach, b: Breach): number => b.length - a.length || a.since - b.since;

/** The stretches of the window from `from` to `now` that `record` shows the board was not watching: between two intervals and from the last reading to `now`, each longer than {@link GAP_MS}. PURE. */
function gapsIn(record: SpanRecord, from: number, now: number): Gap[] {
  const edges = [...record.covered, { from: now, to: now }];
  const gaps = edges.slice(1).map((edge, index) => ({ from: Math.max(edges[index].to, from), ms: edge.from - Math.max(edges[index].to, from) }));
  return gaps.filter(({ ms }) => ms > GAP_MS);
}
