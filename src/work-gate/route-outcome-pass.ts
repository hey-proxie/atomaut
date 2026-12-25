import { closeSync, existsSync, openSync, readFileSync, readSync } from "node:fs";
import { decisionLogPathFrom, decisionSwitchesPath, readSwitches } from "../decisions/decision-provider.ts";
import { ESCALATION_USE } from "../routes/engineer-escalation.ts";
import { windowReadings } from "../routes/engineer-route.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { outsideTrunkOnHost } from "../outside/outside-trunk.ts";
import { HOME_SETTINGS } from "../project/project-config.ts";
import { recordClosedRow, ROUTE_OUTCOMES, type ClosedRowDeps, type RouteOutcome } from "../routes/route-outcome.ts";
import { printDiagnostic, processState } from "../routes/triage-provider.ts";
import { type ClosedRow, measuresOf, pullOutcome, readClosedRows } from "../trace/haiku-tier-report.ts";
import { defaultStore } from "../trace/otel-receiver.ts";
import type { TraceEvent } from "../trace/store.ts";
import { eventOfLine } from "../trace/store/store-reading.ts";

/** How many closed rows one tick writes for. The first run on a host meets every routed row since the log began; the rest are owed still and go on the next tick. */
export const ROWS_PER_TICK = 25;

/** How long after a row closed the store is read for it. The store's GitHub events are minutes behind a merge, so a row is undecided for a few ticks; a row still undecided after this (a pull request left open when the row was closed by hand) stops asking for the store, though it is decided with any read a newer row asks for. */
export const GRACE_MS = 3 * 60 * 60 * 1000;

/** How far back a routing is still looked for a closing. A row routed longer ago and not closed (or closed with a pull request the store never resolved) is left, so the closed-rows read has a floor. */
export const HORIZON_MS = 14 * 24 * 60 * 60 * 1000;

const USE = "model-routing";
const ROUTE_LINE = /^route /;
const ROW_ID = /^row-(\d+)$/;
type Switches = ReturnType<typeof readSwitches>;

/** What the pass is handed. Each read is injected, so a test needs no network and no store. */
export type RouteOutcomePassInput = {
  /** The gate's own condition for the closed-row pass: herdr's listing is complete. `false` is not asked, and says nothing (the claim-label pass has said it). */
  listed: boolean;
  /** The decision log's path and the clock, as `recordClosedRow` takes them; `switches` is resolved by the caller, once, so a host with the use off asks GitHub nothing. */
  record: ClosedRowDeps & { switches: Switches };
  /** The rows closed in `[from, to]`, each with its closing pull request. Throws when the read was refused. */
  closedRows: (from: number, to: number) => ClosedRow[];
  /** The trace store's events about these pull requests (their `gh:<repo>#<n>:` id prefixes) and every compaction, asked only when a row closed within {@link GRACE_MS} is owed an outcome; `null` when it could not be read. */
  events: (prefixes: readonly string[]) => TraceEvent[] | null;
};

export type RouteOutcomePassResult = { written: { row: number; outcome: RouteOutcome }[]; owed: number };

type PullReading = { state: "merged"; rejections: number } | { state: "closed" } | { state: "undecided" };

const firstLine = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split("\n")[0];

const COMPACTION = Buffer.from('"kind":"compaction"');
const CHUNK = 8 * 1024 * 1024;
const NEWLINE = 10;

/**
 * THE LIVE PASS, for the gate's tick: the host's own log and switches, the closed rows through the report's own reader, and the trace store read at most once and only when a row closed lately
 * is owed an outcome. It is the ONE call the gate makes (beside `stripClosedClaims`, #3883), behind that pass's own complete-listing condition. Never throws: a tick that failed here
 * would hold every other order.
 * It runs here and not in the close script, because that script runs on a GitHub runner whose filesystem has no decision log, and the push path's own close loop never records a closed row.
 * The switches are read once above, so an off trunk costs no read.
 * @param seams the gate's own seams: the listing condition, `gh`, the switches reader and the outside trunk's call
 * @param seams.listed the pass's own complete-listing condition
 * @param seams.gh `gh` as the gate holds it, for the closed rows' one list
 * @param seams.readSwitchesOf the host's switches
 * @param seams.outside the outside trunk's call: the live ones by default, and a test's own so that the call is read from what it does
 */
export function recordRouteOutcomesOnHost({ listed, gh, readSwitchesOf = () => readSwitches(decisionSwitchesPath(HOME_SETTINGS), { diagnostic: printDiagnostic, state: processState, read: readFileSync }), outside = outsideTrunkOnHost }: { listed: boolean; gh: (args: string[]) => string; readSwitchesOf?: () => Readonly<Record<string, boolean | undefined>>; outside?: typeof outsideTrunkOnHost }): RouteOutcomePassResult {
  try {
    return runRouteOutcomePass({ listed, gh, readSwitchesOf, outside });
  } catch (err) {
    printDiagnostic(`atomaut: route-outcome pass: not run (${firstLine(err)})`);
    return { written: [], owed: 0 };
  }
}

function runRouteOutcomePass({ listed, gh, readSwitchesOf, outside }: { listed: boolean; gh: (args: string[]) => string; readSwitchesOf: () => Readonly<Record<string, boolean | undefined>>; outside: typeof outsideTrunkOnHost }): RouteOutcomePassResult {
  const say = printDiagnostic;
  const switches = readSwitchesOf();
  outside(switches);
  return routeOutcomePass({ listed, closedRows: (from, to) => readClosedRows(from, to, gh),
    events: storeEventsOrNull,
    record: { logPath: decisionLogPathFrom(stateEntryPath("wake-ledger")), switches, diagnostic: say } });
}

function storeEventsOrNull(prefixes: readonly string[]): TraceEvent[] | null {
  try {
    return readStoreFor(defaultStore(), prefixes);
  } catch {
    return null;
  }
}

/**
 * THE STORE'S EVENTS FOR THESE PULL REQUESTS AND EVERY COMPACTION, without holding the store. The store is 1.1 million events and 460 MB (measured 2026-10-11: `readStore` 6 s, 715 MB resident),
 * which is too much for a gate tick that runs every two minutes, so a line is parsed only when it names one of `prefixes` or is a compaction (a line is JSON written compact, so the
 * substring is the field). The rules are `readStore`'s: the LAST copy of an id is the event, and a relevant line that does not parse THROWS (a damaged store is reported, never read around).
 * An absent store is no events.
 * @param path the trace store's path
 * @param prefixes the id prefixes whose lines are parsed
 * @param chunkBytes a parameter so a test can make a line span chunks
 */
export function readStoreFor(path: string, prefixes: readonly string[], chunkBytes: number = CHUNK): TraceEvent[] {
  if (!existsSync(path)) return [];
  const needles = [COMPACTION, ...prefixes.map((prefix) => Buffer.from(`"id":"${prefix}`))];
  const last = new Map<string, TraceEvent>();
  scanLines(path, chunkBytes, (fd) => storeLineTaker({ fd, last, needles }));
  return [...last.values()];
}

function storeLineTaker({ fd, last, needles }: { fd: number; last: Map<string, TraceEvent>; needles: Buffer[]; }): (line: Buffer) => void {
  let next = 0;
  return (line) => {
    const offset = next;
    next += line.length + 1;
    if (line.length === 0 || !needles.some((needle) => line.includes(needle))) return;
    const event = eventOfLine(line, { fd, offset });
    if (event === null) return;
    last.delete(event.id);
    last.set(event.id, event);
  };
}

function scanLines(path: string, chunkBytes: number, takerOf: (fd: number) => (line: Buffer) => void): void {
  const fd = openSync(path, "r");
  try {
    takeAllLines(fd, chunkBytes, takerOf(fd));
  } finally {
    closeSync(fd);
  }
}

function takeAllLines(fd: number, chunkBytes: number, take: (line: Buffer) => void): void {
  const chunk = Buffer.allocUnsafe(chunkBytes);
  let carry: Buffer = Buffer.alloc(0);
  for (let read = readSync(fd, chunk, 0, chunkBytes, null); read > 0; read = readSync(fd, chunk, 0, chunkBytes, null)) {
    const rest = carry.length === 0 ? chunk.subarray(0, read) : Buffer.concat([carry, chunk.subarray(0, read)]);
    carry = Buffer.from(takeLines({ rest, take }));
  }
  take(carry);
}

/** Takes each complete line of `rest` with `take`, and returns the partial line left after the last newline. */
function takeLines({ rest, take }: { rest: Buffer; take: (line: Buffer) => void; }): Buffer {
  let left = rest;
  for (let end = left.indexOf(NEWLINE); end >= 0; end = left.indexOf(NEWLINE)) {
    take(left.subarray(0, end));
    left = left.subarray(end + 1);
  }
  return left;
}

/**
 * ONE PASS: write the outcome of every routed row that has closed and has none yet. Returns what it wrote. Never throws.
 *
 * `escalated` is the log's own `model-escalation` line for the row (`wake.ts` writes it when it restarts a Haiku start on Sonnet); the merge and the rejections are the store's, and
 * so are the compactions (`measuresOf`, the figure the window report reads).
 * The owed rows are read from the log each tick, so the pass keeps no cursor of its own; a row not yet closed stays owed at the cost of one list entry.
 * A read that fails writes nothing and says so, and the row stays owed, because the log is tuned from and a wrong line is worse than none.
 * @param input the pass's inputs: the listing condition, the log's record, and the closed rows and store reads
 * @param input.listed whether the closed-row listing is complete
 * @param input.record the decision log's path, clock and switches
 * @param input.closedRows the rows closed in a span, each with its closing pull request
 * @param input.events the trace store's events for the given id prefixes, or `null` when unread
 */
export function routeOutcomePass({ listed, record, closedRows, events }: RouteOutcomePassInput): RouteOutcomePassResult {
  const nothing: RouteOutcomePassResult = { written: [], owed: 0 };
  const say = sayOf(record);
  if (!listed || record.logPath === undefined || record.switches[USE] !== true) return nothing;
  const lines = logLines(record.logPath, say);
  if (lines === null) return nothing;
  const now = nowOf(record);
  const owedAt = owedRoutedAt(lines, now);
  if (owedAt.size === 0) return nothing;
  return writeOwedOutcomes({ lines, owedAt, now, closedRows, events, record, say });
}

type OwedPass = Pick<RouteOutcomePassInput, "closedRows" | "events" | "record"> & { lines: unknown[]; owedAt: Map<number, number>; now: number; say: (line: string) => void };

function writeOwedOutcomes({ lines, owedAt, now, closedRows, events, record, say }: OwedPass): RouteOutcomePassResult {
  const closed = closedRowsOrNull(() => closedRows(Math.min(...owedAt.values()), now), say);
  if (closed === null) return { written: [], owed: owedAt.size };
  const due = closed.filter((row) => owedAt.has(row.number)).sort((a, b) => a.number - b.number);
  if (!due.some((row) => row.closedAt >= now - GRACE_MS)) return { written: [], owed: owedAt.size };
  const store = storeOfDue(events, due, say);
  if (store === null) return { written: [], owed: owedAt.size };
  const written = writeDueRows(due, { store, escalated: escalatedIds(lines), record, say });
  return { written, owed: owedAt.size };
}

function closedRowsOrNull(read: () => ClosedRow[], say: (line: string) => void): ClosedRow[] | null {
  try {
    return read();
  } catch (err) {
    say(`atomaut: route-outcome pass: the closed rows could not be read (${firstLine(err)}), so no outcome was written this tick`);
    return null;
  }
}

function storeOfDue(events: RouteOutcomePassInput["events"], due: ClosedRow[], say: (line: string) => void): TraceEvent[] | null {
  const store = events(due.flatMap((row) => (row.pr === null ? [] : [`gh:${row.pr.repo}#${row.pr.number}:`])));
  if (store === null) {
    say(`atomaut: route-outcome pass: the trace store could not be read, so the ${due.length} closed row(s) owed an outcome got none this tick`);
  }
  return store;
}

function escalatedIds(lines: unknown[]): Set<string> {
  return new Set(lines.flatMap((line) => {
    const entry = line as { use?: unknown; id?: unknown } | null;
    return entry?.use === ESCALATION_USE && typeof entry.id === "string" ? [entry.id] : [];
  }));
}

type DueContext = { store: TraceEvent[]; escalated: Set<string>; record: RouteOutcomePassInput["record"]; say: (line: string) => void };

function writeDueRows(due: ClosedRow[], context: DueContext): RouteOutcomePassResult["written"] {
  const written: RouteOutcomePassResult["written"] = [];
  for (const row of due) {
    if (written.length >= ROWS_PER_TICK) break;
    writeDueRow(row, written, context);
  }
  return written;
}

function writeDueRow(row: ClosedRow, written: RouteOutcomePassResult["written"], context: DueContext): void {
  if (row.unresolved === true) {
    context.say(`atomaut: route-outcome pass: row ${row.number} has no outcome written this tick: its closing pull request names no repository the pass can read`);
    return;
  }
  const entry = writeOneRowOutcome(row, context);
  if (entry !== null) written.push(entry);
}

/**
 * @param record the record's own dependencies, as `routeOutcomePass` takes them
 */
function sayOf(record: RouteOutcomePassInput["record"]) {
  return record.diagnostic ?? printDiagnostic;
}

/**
 * @param record the record's own dependencies, as `routeOutcomePass` takes them
 */
function nowOf(record: RouteOutcomePassInput["record"]) {
  return (record.now ?? Date.now)();
}

function owedRoutedAt(lines: unknown[], now: number): Map<number, number> {
  const outstanding = new Set(windowReadings(lines).filter((reading) => !(ROUTE_OUTCOMES as readonly unknown[]).includes(reading.outcome)).map((reading) => reading.row));
  const routedAt = routedAtByRow(lines, outstanding);
  return new Map([...routedAt].filter(([, at]) => at >= now - HORIZON_MS));
}

/**
 * THE LOG'S ROUTED LINES AS THE EARLIEST TIME EACH OWED ROW WAS ROUTED, keyed by row number. A line that does not route an outstanding row -- malformed, another use, no outcome of the vocabulary, no time -- is skipped.
 * @param lines the decision log's lines, as `logLines` read them
 * @param outstanding the rows the log routed and holds no outcome of the vocabulary for
 */
function routedAtByRow(lines: unknown[], outstanding: Set<number>): Map<number, number> {
  const routedAt = new Map<number, number>();
  for (const line of lines) {
    const routed = routedLineOf(line, outstanding);
    if (routed !== null) routedAt.set(routed.row, Math.min(routed.at, routedAt.get(routed.row) ?? routed.at));
  }
  return routedAt;
}

function routedLineOf(line: unknown, outstanding: Set<number>): { row: number; at: number } | null {
  const entry = line as { use?: unknown; id?: unknown; outcome?: unknown; at?: unknown } | null;
  const row = typeof entry?.id === "string" ? Number(ROW_ID.exec(entry.id)?.[1]) : Number.NaN;
  const isMalformedRouteLine = entry?.use !== USE || !outstanding.has(row) || typeof entry.outcome !== "string" || !ROUTE_LINE.test(entry.outcome);
  if (isMalformedRouteLine || typeof entry.at !== "number") return null;
  return { row, at: entry.at };
}

/**
 * THE OUTCOME ONE DUE ROW IS WRITING, from the store's reading of its closing pull request: a merge with its rejections or a close, decided by the store's own events, or `null` when the store says nothing it can be decided from.
 * @param row the closed row owed an outcome
 * @param options the store's events, the escalation list, and the record's own dependencies
 * @param options.store the trace store's events for these pull requests and every compaction
 * @param options.escalated the log's own `model-escalation` line ids
 * @param options.record the record's own dependencies, as `routeOutcomePass` takes them
 */
function writeOneRowOutcome(row: ClosedRow, { store, escalated, record }: { store: TraceEvent[]; escalated: Set<string>; record: RouteOutcomePassInput["record"]; }): RouteOutcomePassResult["written"][number] | null {
  const reading: PullReading = row.pr === null ? { state: "closed" } : pullReading(store, row.pr);
  if (reading.state === "undecided") return null;
  const facts = { mergedPr: reading.state === "merged", rejectedReviews: reading.state === "merged" ? reading.rejections : 0, escalated: escalated.has(`row-${row.number}`),
    compactions: measuresOf({ number: row.number, haiku: false, closedAt: 0, pr: null }, store).compactions };
  const outcome = recordClosedRow(row.number, facts, record);
  if (outcome !== null) return { row: row.number, outcome };
  return null;
}

/**
 * The log's lines as values; a line that is not JSON (a half-written tail) is skipped, as `route-outcome.ts` skips it. `null` when the log could not be read.
 * @param logPath the decision log's path
 * @param say where a read that fails is reported
 */
function logLines(logPath: string, say: (line: string) => void): unknown[] | null {
  try {
    return readFileSync(logPath, "utf8").split("\n").filter((line) => line !== "").flatMap((line) => parsedLogLine(line));
  } catch (err) {
    if ((err as { code?: string })?.code !== "ENOENT") say("atomaut: route-outcome pass: the decision log could not be read, so no outcome was written");
    return null;
  }
}

function parsedLogLine(line: string): unknown[] {
  try {
    return [JSON.parse(line) as unknown];
  } catch {
    return [];
  }
}

/**
 * What the store says of a closing pull request: a merge with its rejections, a close with no merge, or nothing it can be decided from (not reached yet, or still open).
 * It reads the trace store, not one `gh pr view` per row: a new file outside `src/ticket-port/` may not gain a `gh` call, and the store already holds each pull request's `reviewed` and `merged` events.
 * Its facts are the ones `pullOutcome` reads, the one definition of first pass that the stop rule and `route-guard.ts` also read.
 * A store that lags is not a pull request that did not merge, so a pull request the store has not decided is held, not written as closed without a merge.
 * @param events the trace store's events
 * @param pr the closing pull request, by repository and number
 * @param pr.repo the repository the pull request is in
 * @param pr.number the pull request's number
 */
function pullReading(events: readonly TraceEvent[], pr: { repo: string; number: number }): PullReading {
  const prefix = `gh:${pr.repo}#${pr.number}:`;
  const own = events.filter((event) => event.source === "github" && event.id.startsWith(prefix));
  const { merged, rejections } = pullOutcome(own, pr);
  if (merged) return { state: "merged", rejections };
  return own.some((event) => event.kind === "closed") ? { state: "closed" } : { state: "undecided" };
}
