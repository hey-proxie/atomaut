/**
 * The queue-flow readings: the open rows, the rows touched in the window and the label events, read from GitHub and turned into the figures the flow section prints. Nothing here prints; `queue-flow-section.ts` does.
 */
import { countable, gh, HOURS_MS, REPO } from "../board/board-data.ts";
import { editionDay } from "../board/board-discussion.ts";
import type { LabelEvent } from "../claims/claim-provenance.types.ts";
import { claimsFromEvents, labelEventsByIssue, parseEventLines } from "../claims/claim-provenance/claim-windows.ts";
import { present } from "../lib/present.ts";
import { presentFields } from "../lib/received.ts";
import { everyItemShaped } from "../lib/shaped.ts";
import { rows } from "../plugins/rows.ts";
import { BACKLOG_LABEL, READY_LABEL } from "../project/project-vocabulary.ts";
import type { DayCount, FlowIssueRow, FlowListedRow, FlowReadingsInput, MeasureClaimInput, NumberedRow, OpenRowAgeInput, ReadyToClaimWaits } from "./queue-flow-readings.types.ts";

export const FLOW_DAYS = 14;
/** The listing's cap. A listing of exactly this many rows may be TRUNCATED, and is printed as a floor. */
export const FLOW_LIST_LIMIT = 1000;

const DAY_MS = 24 * HOURS_MS;
export const YOUNG_DAYS = 2;
export const AGING_DAYS = 7;

/**
 * The order of two strings by their UTF-16 code units, which is the order `Array#sort` gives them without a compare function.
 * @param a the first string
 * @param b the second string
 */
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

/**
 * `gh issue list` cannot page, and past 1000 issues it drops the oldest rows, which are the open ones the age reading counts, so the open rows and the window's rows are read separately.
 * The window's rows come from REST, which leaves pull requests out where `issues` would return them. An unreadable label-event log is recorded in the edition, never swallowed, because the other two readings do not depend on it.
 * @param now the instant the window counts back from, in milliseconds
 */
export function readFlow(now: number) {
  const read = readFlowRows(now);
  try {
    const raw = rows().labelEventLogTextOf({ repo: REPO, run: gh });
    return flowReadings({ ...read, events: labelEventsByIssue(parseEventLines(raw)), now });
  } catch (error) {
    return flowReadings({ ...read, events: null, eventsError: `the label-event log could not be read (${(error as Error).message.split("\n", 1)[0]})`, now });
  }
}

function readFlowRows(now: number) {
  const shape = "number,state,createdAt,closedAt,labels";
  const openRows = rows().rowsListedIn({ repo: REPO, state: "open", limit: FLOW_LIST_LIMIT, fields: shape, run: gh }).map((row: unknown) => presentFields<FlowListedRow>(row));
  const since = new Date(now - (FLOW_DAYS + 1) * DAY_MS).toISOString();
  const windowRows = jsonLines(rows().windowRowsTextOf({ repo: REPO, since, run: gh }));
  return { rows: mergeFlowRows(openRows, windowRows), capped: openRows.length >= FLOW_LIST_LIMIT,
    source: `every open issue (\`gh issue list --state open --limit ${FLOW_LIST_LIMIT}\`) plus every issue updated since ${since} (paged REST, not capped)` };
}

/**
 * Pure: the union of the open rows and the rows touched in the window, one entry per issue.
 * @template {{ number: number }} Row
 * @param openRows the rows of every open issue
 * @param windowRows the rows updated since the window's start
 */
export function mergeFlowRows<Row extends NumberedRow>(openRows: Row[], windowRows: Row[]) {
  return new Map([...windowRows, ...openRows].map((r) => [r.number, r])).values().toArray();
}

/** @param raw one JSON object per line, as `--paginate` with a `--jq` that emits objects prints them */
function jsonLines(raw: string) {
  const listed: unknown[] = raw.split("\n").filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
  return everyItemShaped<FlowListedRow>(listed, "the issues updated in the window").map((row) => presentFields<FlowListedRow>(row));
}

/**
 * A null `events` is reported as unread, never as an empty history, since the log could not be read.
 * `source` and `capped` come from a reader that knows how it read: `readFlow` pages, so it is not capped. The log covers pull requests too, so it is cut to the rows in the issue listing, the only rows ever claimed.
 * @param given the rows and how they were read
 * @param given.rows the issue rows, open and closed
 * @param given.listLimit the cap the listing was taken with
 * @param given.source what the rows were read from, for the edition to say
 * @param given.capped whether the listing hit its cap
 * @param given.events the label events by issue number, or null when the log was not read
 * @param given.eventsError why the event log was not read, when it was not
 * @param given.now the instant the windows count back from, in milliseconds
 */
export function flowReadings({ rows, listLimit = FLOW_LIST_LIMIT, source, capped = rows.length >= listLimit, events, eventsError, now }: FlowReadingsInput) {
  const sinceMs = now - FLOW_DAYS * DAY_MS;
  const open = rows.filter((r) => r.state === "OPEN")
    .map((r) => ({ ...r, labelNames: r.labelNames ?? present(r.labels, "a listed row's labels").map((label) => label.name) }));
  const perDay = filedAndClosedPerDay(rows, now);
  const issueNumbers = new Set(rows.map((r) => r.number));
  const rowEvents = events && new Map([...events].filter(([n]) => issueNumbers.has(n)));
  const latency = latencyReading(rowEvents, eventsError, sinceMs);
  const oldestListed = rows.flatMap((r) => (r.createdAt ? [r.createdAt] : [])).toSorted(compareCodeUnits)[0] ?? null;
  return { now, listed: rows.length, capped, listLimit, oldestListed, perDay, latency,
    source: source ?? `\`gh issue list --state all --limit ${listLimit}\``, ages: openRowAges(countable(open), now) };
}

function latencyReading(rowEvents: Map<number, LabelEvent[]> | null, eventsError: string | undefined, sinceMs: number) {
  return rowEvents === null
    ? { status: ("unread" as const), reason: eventsError ?? "the event log was not read" }
    : { status: ("read" as const), ...readyToClaimWaits(rowEvents, sinceMs) };
}

/**
 * Filed and closed per London day over the last `FLOW_DAYS` days, today included and partial. A row counts as closed on the day of its LATEST close, sweeps and not-planned included, so closed is not engineer throughput.
 * @param rows the issue rows, with their creation and close times
 * @param now the instant the last day is counted back from, in milliseconds
 */
export function filedAndClosedPerDay(rows: FlowIssueRow[], now: number): DayCount[] {
  const days = lastDays(now).map((day) => ({ day, filed: 0, closed: 0 }));
  const byDay = new Map(days.map((d) => [d.day, d]));
  for (const row of rows) {
    countFiled(row.createdAt, byDay);
    countClosed(row, byDay);
  }
  return days;
}

function countFiled(createdAt: string | undefined, byDay: Map<string, DayCount>): void {
  const filed = byDay.get(londonDay(createdAt) ?? "");
  if (filed) filed.filed += 1;
}

function countClosed(row: FlowIssueRow, byDay: Map<string, DayCount>): void {
  const closed = row.state === "CLOSED" && row.closedAt ? byDay.get(londonDay(row.closedAt) ?? "") : undefined;
  if (closed) closed.closed += 1;
}

/**
 * The day is LONDON's, from `editionDay`, like the edition's own title: a second zone here is the split that guard exists to stop.
 * @param iso the ISO time to take the day of, if there is one
 * @returns the London day, or null when there is no time
 */
export function londonDay(iso?: string): string | null {
  return iso ? editionDay(new Date(Date.parse(iso))) : null;
}

/**
 * The last `FLOW_DAYS` London days, oldest first. It steps back in half-days and drops repeats, because a 23-hour day (spring forward) can be skipped whole by a 24-hour step.
 * @param now the instant the last day is counted back from, in milliseconds
 */
function lastDays(now: number): string[] {
  const days: string[] = [];
  for (let step = 0; days.length < FLOW_DAYS; step += 1) {
    const day = editionDay(new Date(now - step * (DAY_MS / 2)));
    if (!days.includes(day)) days.unshift(day);
  }
  return days;
}

/**
 * Each claim that began inside the window is timed from the row's latest `ready` label at or before the claim, and never from before the end of the row's previous claim, so a re-claimed row measures from its release.
 * A claim with no `ready` event before it, or no recorded start, is counted in `unmeasurable` and left out, since "could not be timed" and "took no time" must not share a value.
 * @param byNumber the label events of each issue, by issue number
 * @param sinceMs the instant the window starts, in milliseconds
 */
export function readyToClaimWaits(byNumber: Map<number, LabelEvent[]>, sinceMs: number): ReadyToClaimWaits {
  const waitsMs: number[] = [];
  let unmeasurable = 0;
  for (const events of byNumber.values()) {
    unmeasurable += claimWaitsOf(events, sinceMs, waitsMs);
  }
  return { waitsMs, unmeasurable };
}

function claimWaitsOf(events: LabelEvent[], sinceMs: number, waitsMs: number[]): number {
  let unmeasurable = 0;
  const readyAt = events.filter((labelEvent) => labelEvent.event === "labeled" && labelEvent.label === READY_LABEL)
    .map((labelEvent) => Date.parse(labelEvent.at)).toSorted((a, b) => a - b);
  const claims = claimsFromEvents(events);
  for (const [position, claim] of claims.entries()) {
    const measured = measureClaim({ claim, priorClaims: claims.slice(0, position), readyAt, sinceMs });
    if (measured === "unmeasurable") unmeasurable += 1;
    else if (measured !== null) waitsMs.push(measured);
  }
  return unmeasurable;
}

function measureClaim({ claim, priorClaims, readyAt, sinceMs }: MeasureClaimInput): number | "unmeasurable" | null {
  const from = claim.from ? Date.parse(claim.from) : NaN;
  if (Number.isNaN(from)) return claim.to && Date.parse(claim.to) >= sinceMs ? "unmeasurable" : null;
  if (from < sinceMs) return null;
  const priorEnds = priorClaims.map((c) => (c.to ? Date.parse(c.to) : NaN)).filter((t) => t <= from);
  const anchor = Math.max(-Infinity, ...readyAt.filter((t) => t <= from), ...priorEnds);
  return anchor === -Infinity ? "unmeasurable" : from - anchor;
}

/**
 * Age of each open row in buckets, split ready / backlog / everything else so the three sum to the open count the Queue section prints.
 * @param open the open rows, with their creation time and label names
 * @param now the instant ages are counted to, in milliseconds
 */
export function openRowAges(open: OpenRowAgeInput[], now: number) {
  const split = { ready: emptyAgeBuckets(), backlog: emptyAgeBuckets(), other: emptyAgeBuckets() };
  for (const row of open) {
    const group = row.labelNames.includes(READY_LABEL) ? split.ready
      : (row.labelNames.includes(BACKLOG_LABEL) ? split.backlog : split.other);
    group[ageBucket((now - Date.parse(row.createdAt ?? "")) / DAY_MS)] += 1;
  }
  return split;
}

const emptyAgeBuckets = () => ({ young: 0, aging: 0, old: 0 });

function ageBucket(ageDays: number): "young" | "aging" | "old" {
  if (ageDays < YOUNG_DAYS) return "young";
  return ageDays <= AGING_DAYS ? "aging" : "old";
}
