/**
 * Every session read, added up: a row per skill and per ticket by model, the causes largest first, the later reviews by what stood before them, and the Stop hooks. PURE.
 */
import { REVIEW } from "./session-walk.ts";
import type { Before, Cause, HelperFigure, HookTime, Report, Row, SessionCost, SessionRead, SessionRow, SessionSpan, SkillRow, SkillTally, Span, StopFiring, StopReport } from "./skill-cost.types.ts";
import { addSpend, unitsIn } from "./units.ts";
import { whole } from "./whole.ts";

const LATER_KINDS: readonly Before[] = ["none", "change", "shell"];
const HALF = 0.5;
const NEARLY_ALL = 0.95;

export function reportOf(reads: readonly SessionRead[]): Report {
  const sessions = reads.filter((read): read is SessionCost => "spans" in read);
  return { ...figuresOf(sessions), unread: reads.flatMap(unreadOf) };
}

/** Every figure over the `sessions` that could be read. */
function figuresOf(sessions: readonly SessionCost[]): Omit<Report, "unread"> {
  const spans = sessions.flatMap((each) => each.spans);
  return {
    sessions: sessions.length,
    totalUnits: sessions.reduce((sum, { total }) => sum + unitsIn(total), 0),
    skills: skillRows(sessions),
    tickets: ticketRows(sessions),
    causes: causesOf(sessions, spans),
    laterReviews: laterReviews(spans),
    stops: stopReport(sessions.flatMap((each) => each.stops)),
  };
}

/** What of one session's `read` could not be read. */
function unreadOf(read: SessionRead): string[] {
  const why = "unreadable" in read ? [read.unreadable] : read.unread;
  return why.map((each) => `${read.ticket} ${read.session}: ${each}`);
}

function skillRows(sessions: readonly SessionCost[]): SkillRow[] {
  const rows = new Map<string, SkillTally>();
  const spans = sessions.flatMap(({ session, spans: each }) => each.map((span) => ({ session, span })));
  for (const each of spans) addSpan(rows, each);
  return rows.values().map(({ seen, ...row }) => ({ ...row, sessions: seen.size })).toArray();
}

function addSpan(rows: Map<string, SkillTally>, { session, span }: SessionSpan): void {
  const { skill, isNested = false } = span;
  for (const [model, spend] of Object.entries(span.spend)) addCall(rows, { session, row: { name: skill, model, isNested, spend } });
}

/** Adds one call's `row`, made in `session`, to its skill's in `rows`. */
function addCall(rows: Map<string, SkillTally>, { session, row }: SessionRow): void {
  const key = `${row.name} ${row.isNested} ${row.model}`;
  const { calls = 0, spend: before, seen = new Set<string>() } = rows.get(key) ?? {};
  rows.set(key, { ...row, calls: calls + 1, spend: addSpend(before, row.spend), seen: seen.add(session) });
}

function ticketRows(sessions: readonly SessionCost[]): Row[] {
  const rows = new Map<string, Row>();
  const spent = sessions.flatMap(({ ticket, total }) => Object.entries(total).map(([model, spend]) => ({ name: ticket, model, spend })));
  for (const row of spent) addRow(rows, row);
  return rows.values().toArray();
}

/** Adds one session's spend, its ticket's `name`, `model` and `spend`, to its ticket's row in `rows`. */
function addRow(rows: Map<string, Row>, { name, model, spend }: Row): void {
  const key = `${name} ${model}`;
  rows.set(key, { name, model, spend: addSpend(rows.get(key)?.spend, spend) });
}

/** The units of all `spans`. */
const spanUnits = (spans: readonly Span[]): number => spans.reduce((sum, { spend }) => sum + unitsIn(spend), 0);

/** The candidate causes of the cost of `sessions` and their `spans`, largest first. */
function causesOf(sessions: readonly SessionCost[], spans: readonly Span[]): Cause[] {
  const causes = [...reviewCauses(spans.filter(({ skill }) => skill === REVIEW)), helperCause(sessions), ...skillCauses(spans)];
  return causes.filter(({ units }) => units > 0).toSorted((a, b) => b.units - a.units);
}

/** The causes inside `reviews`. The fixing is also part of the first and later reviews, which its note says. */
function reviewCauses(reviews: readonly Span[]): Cause[] {
  const later = reviews.filter(({ nth }) => nth > 1);
  const fixingIn = (spans: readonly Span[]) => spans.reduce((sum, span) => sum + span.fixingUnits, 0);
  return [
    { name: "later reviews, asked again after a commit", units: spanUnits(later), note: `${later.length} calls, their helpers included` },
    { name: "fixing and checking inside reviews", units: fixingIn(reviews), note: `turns after a review's first edit or test run; ${whole(fixingIn(later))} of these units are also in the later reviews` },
    { name: "first reviews", units: spanUnits(reviews.filter(({ nth }) => nth === 1)), note: `the first ${REVIEW} of each session, its fixing included` },
  ];
}

/** What the helper agents of `sessions` spent. */
function helperCause(sessions: readonly SessionCost[]): Cause {
  const sum = (of: HelperFigure) => sessions.reduce((total, { helpers }) => total + of(helpers), 0);
  return { name: "helper agents", units: sum(({ units }) => units), note: `${sum(({ count }) => count)} helpers; their units are also in the span each started in` };
}

/** One cause for each skill of `spans` that is not the review. */
function skillCauses(spans: readonly Span[]): Cause[] {
  const own = spans.filter((span) => span.skill !== REVIEW && !span.isNested);
  return Map.groupBy(own, ({ skill }) => skill).entries()
    .map(([skill, each]) => ({ name: `the ${skill} skill`, units: spanUnits(each), note: "from its call to its end" })).toArray();
}

/** The later reviews among `spans`, by what stood before each. */
function laterReviews(spans: readonly Span[]): Report["laterReviews"] {
  const entries = LATER_KINDS.map((kind) => {
    const found = spans.filter(({ before }) => before === kind);
    return [kind, { count: found.length, units: spanUnits(found) }] as const;
  });
  return Object.fromEntries(entries) as Report["laterReviews"];
}

function stopReport(stops: readonly StopFiring[]): StopReport {
  const sent = stops.filter((stop) => stop.isSentBack);
  const silent = stops.filter((stop) => !stop.isSentBack);
  return { firings: stops.length, silent: silent.length, sentBack: sent.length, hooks: hookTimes(stops), addedSilent: addedBy(silent), addedSentBack: addedBy(sent) };
}

/** What the next turn gained after the firings of `stops` that had one. */
function addedBy(stops: readonly StopFiring[]): StopReport["addedSilent"] {
  const values = stops.map(({ added }) => added).filter((added) => added !== undefined);
  return { count: values.length, median: rank(values, HALF) };
}

function hookTimes(stops: readonly StopFiring[]): HookTime[] {
  const byName = Map.groupBy(stops.flatMap((stop) => stop.hooks), ({ name }) => name);
  return byName.entries().map(([name, runs]) => {
    const times = runs.map(({ ms }) => ms);
    return { name, firings: times.length, medianMs: rank(times, HALF), p95Ms: rank(times, NEARLY_ALL) };
  }).toArray();
}

/** The value `share` of the way up the sorted `values`; 0 for none. */
function rank(values: readonly number[], share: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? 0;
}
