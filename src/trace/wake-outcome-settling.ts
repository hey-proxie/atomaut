/**
 * How the wake events of the store get their outcome and run id: the prompt:session sends, the lines of the served-by-run files, and the gh call ledgers.
 */
import { type TraceEvent, hourOf, hoursNotShort, OUTCOME_QUIET_MS, sendsOfLogs, subjectOf, subjectsOf as subjectsOfKey, wakeOutcomes } from "./store.ts";
import { askedEvidence, callEntries, keepAsked, storedCallsPerHour, waitingWakeIds, wakeEntries } from "./store/index-queries.ts";
import type { IndexView, TraceIndex } from "./store/trace-index.types.ts";
import { wakeWindow } from "./store/wake-outcomes.ts";
import { attempt } from "../lib/attempt.ts";
import { existsSync, readFileSync } from "node:fs";
import { parseLedger as parseGhLedger } from "../gh-ledger/parse-ledger.ts";
import { parseRollup, rollupPathOf } from "../gh-ledger/hourly-callers.ts";
import { MS_PER_HOUR } from "./trace-time.ts";

export type OutcomesReport = { settled: number; wrote: number; noOp: number; escalated: number; unknown: number; countedHours: number; pending: number; failed: string[]; };

/** How many wakes are ruled on in one write transaction, so a run that has many of them never holds another writer off for long. */
const WAKES_PER_TRANSACTION = 100;

/** A batch of outcomes is written when the oldest wake that can be settled is this old, and every wake that can be settled goes in it. */
export const SETTLE_AFTER_MS = 3 * MS_PER_HOUR;

/**
 * Put `outcome` and `runId` on the wake events the store has settled (agent-org#487), as ONE write per batch (see {@link SETTLE_AFTER_MS}). A source that cannot be read leaves every wake as it was: a wake is never told from the sources that did read. An unreadable `gh` ledger is the
 * `ghCalls` report's failure and is not counted twice; an unreadable `prompt:session` log is this report's. A host with no ledger file at all writes nothing.
 * A wake a run served has no transcript, so its own record is the event, and its outcome is told, not inferred. Outcomes are written before the sources below are asked, because a host with no gh ledger still has served wakes.
 * Only the hourly run settles them: ruling sooner could call `no-op` a wake whose last turn is still held back, and that ruling is final. A wake is read again only when what it was ruled on changed.
 * A host with no ledger has nothing to tell from, so its wakes stay absent and print as null.
 * A span with no end cannot be whole in the ledger, and its scan would never end.
 * A seat's wake is marked servedBy "seat" where its outcome is written; one settled before that carries no servedBy, which says nothing, and is counted as neither.
 * @param settling the store, the sources of outcomes, and the time
 * @param settling.index the store's index
 * @param settling.ghLedgers the gh call ledger files
 * @param settling.promptLogs the prompt:session log files
 * @param settling.servedLogs the served-by-run files
 * @param settling.now the time of the run
 * @param settling.light whether this is a light run
 */
export function settleWakeOutcomes({ index, ghLedgers, promptLogs, servedLogs = [], now, light = false }: { index: TraceIndex; ghLedgers: string[]; promptLogs: string[]; servedLogs?: string[]; now: number; light?: boolean; }): OutcomesReport {
  const serving = settleServedWakes(index, servedLogs);
  const report = { ...emptyReport(), failed: serving.failed, settled: serving.events.length, wrote: serving.events.length };
  if (light || !ghLedgers.some((file) => existsSync(file))) return report;
  const prompted = attempt(() => sendsOfLogs(promptLogs.filter((file) => existsSync(file)).map((file) => readFileSync(file, "utf8"))));
  if (!prompted.ok) return { ...report, failed: [`wake outcomes not derived, a prompt:session log cannot be read: ${(prompted.error as Error).message}`] };
  const hours = attempt(() => hoursNotShort(ledgerCallsPerHour(ghLedgers), storedCallsPerHour(index)));
  if (!hours.ok) return report;
  return settleCorrected({ index, now, report, sends: prompted.value, counted: hours.value });
}

/**
 * Appends the wake events the served-by-run files held, and returns them with what was failed.
 * @param index the store the events go into
 * @param servedLogs the served-by-run files
 * @returns the events appended and the failures
 */
function settleServedWakes(index: TraceIndex, servedLogs: string[]) {
  const serving = servedWakeEvents({ files: servedLogs, held: index });
  index.upsert(serving.events);
  return serving;
}

function emptyReport(): OutcomesReport {
  return { settled: 0, wrote: 0, noOp: 0, escalated: 0, unknown: 0, countedHours: 0, pending: 0, failed: [] };
}

/**
 * Appends the corrected wakes of a store and tallies them, unless none is old enough to settle.
 * @param settling the store, the clock, the report so far, the prompt sends and the counted hours
 * @param settling.index the store the outcomes go into
 * @param settling.now the clock
 * @param settling.report the report so far
 * @param settling.sends the sends the prompt logs hold
 * @param settling.counted the hours the ledger counts
 * @returns the finished report
 */
function settleCorrected({ index, now, report, sends, counted }: { index: TraceIndex; now: number; report: OutcomesReport; sends: ReturnType<typeof sendsOfLogs>; counted: Set<string>; }): OutcomesReport {
  const corrected = correctedWakes(index, { sends, readable: readableOf(counted), now });
  const withHours = { ...report, countedHours: counted.size, pending: corrected.length };
  if (corrected.length === 0 || Math.min(...corrected.map((wake) => wake.at)) > now - SETTLE_AFTER_MS) return withHours;
  index.upsert(corrected.map((wake) => ({ ...wake, servedBy: "seat" } as TraceEvent)));
  return tallyOutcomes(withHours, corrected);
}

/** What a wake is ruled on, past the events of the store. */
type Ruling = { sends: ReturnType<typeof sendsOfLogs>; readable: (from: number, to: number) => boolean; now: number; };

function correctedWakes(index: TraceIndex, ruling: Ruling): TraceEvent[] {
  const ids = waitingWakeIds(index);
  const corrected: TraceEvent[] = [];
  for (let first = 0; first < ids.length; first += WAKES_PER_TRANSACTION) {
    corrected.push(...index.locked((view) => ids.slice(first, first + WAKES_PER_TRANSACTION).flatMap((id) => correctionOf(view, id, ruling))));
  }
  return corrected;
}

/**
 * The corrected copy of the wake `id`, if `wakeOutcomes` has one by this `ruling`. Its events are read through `view` only when the index shows that something it is ruled on has changed since it was last
 * read for nothing.
 */
function correctionOf(view: IndexView, id: string, ruling: Ruling): TraceEvent[] {
  const found = evidenceOf(view, id, ruling);
  if (found === null || askedEvidence(view, id) === found.evidence) return [];
  const corrected = wakeOutcomes({ events: found.entries.map(view.read), ...ruling }).filter((copy) => copy.id === id);
  if (corrected.length === 0) keepAsked(view, id, found.evidence);
  return corrected;
}

/**
 * What the wake `id` is ruled on, as the index of `view` holds it: the lines to read, and a text that changes when the ruling could: the wake, its turns, the session's next order, the calls and sends of its
 * window (`sends`), whether that window's hours are counted (`readable`), or whether its quiet time is over at `now`. Null for a wake with no turn, which is not ruled on.
 */
function evidenceOf(view: IndexView, id: string, { sends, readable, now }: Ruling) {
  const entries = wakeEntries(view, id);
  if (entries === null || entries.turns.length === 0) return null;
  const { wake, next, turns } = entries;
  const lastTurnAt = Math.max(...turns.map((turn) => turn.at));
  const span = wakeWindow({ wakeAt: wake.at, lastTurnAt, nextAt: next?.at });
  const calls = callEntries(view, turns.map((turn) => turn.owner), span);
  const evidence = JSON.stringify([wake.offset, turns.map((turn) => turn.offset), next?.id ?? null, calls.length, Math.max(0, ...calls.map((call) => call.offset)),
    sends.filter((send) => send.at >= span.from && send.at <= span.to), readable(span.from, span.to), next === undefined && now - lastTurnAt < OUTCOME_QUIET_MS]);
  return { evidence, entries: [wake, ...(next ? [next] : []), ...turns, ...calls] };
}

/**
 * The predicate that says whether every hour of a span of time is counted.
 * @param counted the counted hours
 * @returns the predicate over the span's start and end
 */
function readableOf(counted: Set<string>) {
  return (from: number, to: number) => {
    if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
    for (let hour = Math.floor(from / MS_PER_HOUR) * MS_PER_HOUR; hour <= to; hour += MS_PER_HOUR) if (!counted.has(hourOf(hour))) return false;
    return true;
  };
}

/**
 * Counts the corrected wakes by outcome into the report. Every wake is settled, and one that is none of the three outcomes is unknown.
 * @param report the report so far
 * @param corrected the corrected wakes
 * @returns the report with the wakes counted
 */
function tallyOutcomes(report: OutcomesReport, corrected: TraceEvent[]): OutcomesReport {
  const wrote = corrected.filter((wake) => wake.outcome === "wrote").length;
  const noOp = corrected.filter((wake) => wake.outcome === "no-op").length;
  const escalated = corrected.filter((wake) => wake.outcome === "escalated").length;
  return { ...report, settled: report.settled + corrected.length, wrote: report.wrote + wrote, noOp: report.noOp + noOp, escalated: report.escalated + escalated, unknown: report.unknown + corrected.length - wrote - noOp - escalated };
}

/**
 * The wake events of the wakes a run served (agent-org#904): one per line of the `served-by-run` files `serve-by-run.ts` appends to, `servedBy: "run"` with the run's id and the
 * outcome the run told (`wrote`). The id is `wake:<session>:<at>`, as a seat's is, so a line read twice is the same event and the store holds it once; one the store already
 * holds (`held`) is not built again. A line that is not a record is listed in `failed` by file and skipped, and a file that cannot be read is listed and the rest are read.
 * @param served the served-by-run files and the ids the store already holds
 * @param served.files the served-by-run files
 * @param served.held the ids the store holds
 */
export function servedWakeEvents({ files, held }: { files: string[]; held: HeldIds; }): { events: TraceEvent[]; failed: string[]; } {
  const tally: ServedTally = { held, seen: new Set(), events: [], failed: [] };
  for (const file of files) if (existsSync(file)) readServedFile(file, tally);
  return { events: tally.events, failed: tally.failed };
}

/** Whether the store holds an id. */
type HeldIds = { has: (id: string) => boolean; };

type ServedTally = { held: HeldIds; seen: Set<string>; events: TraceEvent[]; failed: string[]; };

function readServedFile(file: string, tally: ServedTally) {
  const text = attempt(() => readFileSync(file, "utf8"));
  if (!text.ok) return void tally.failed.push(`${file}: ${(text.error as Error).message}`);
  for (const line of text.value.split("\n").filter((rawLine) => rawLine.trim() !== "")) readServedLine(line, file, tally);
}

function readServedLine(line: string, file: string, tally: ServedTally) {
  const parsed = attempt<any>(() => JSON.parse(line));
  if (!parsed.ok) return void tally.failed.push(`${file}: a line is not JSON`);
  const record = parsed.value;
  if (!isServedRecord(record)) return void tally.failed.push(`${file}: a line is not a served-by-run record`);
  addServedWake(record, tally);
}

function isServedRecord(record: any) {
  return record?.servedBy === "run" && typeof record.at === "number" && Number.isFinite(record.at) && typeof record.session === "string" && typeof record.causeKey === "string"
    && typeof record.runId === "string" && record.runId !== "";
}

function addServedWake(record: any, { held, seen, events }: ServedTally) {
  const id = `wake:${record.session}:${record.at}`;
  if (held.has(id) || seen.has(id)) return;
  seen.add(id);
  events.push({
    id, kind: "wake", source: "wake-ledger", at: record.at, session: record.session, ...subjectOf(record.causeKey), ...subjectsOfKey(record.causeKey),
    cause: typeof record.cause === "string" ? record.cause : null, causeKey: record.causeKey, wakeId: id, outcome: "wrote", runId: record.runId, servedBy: "run",
  } as TraceEvent);
}

/**
 * The calls per UTC hour and account that the ledger files and their `.hourly` rollups say were made (the lines still in a file and the rows of what a trim dropped never overlap, so they
 * are added). A file that is absent has none; one that cannot be read throws, so the caller can say the hours are unknown rather than count them from the files that did read.
 * @param ledgers the gh call ledger files
 */
function ledgerCallsPerHour(ledgers: string[]): Map<string, number> {
  const calls: Map<string, number> = new Map();
  const add = (hour: string, account: string, made: number) => calls.set(`${hour}\t${account}`, (calls.get(`${hour}\t${account}`) ?? 0) + made);
  for (const file of ledgers) if (existsSync(file)) addLedgerCalls(file, add);
  return calls;
}

function addLedgerCalls(file: string, add: (hour: string, account: string, made: number) => void) {
  const rollup = rollupPathOf(file);
  for (const entry of parseGhLedger(readFileSync(file, "utf8"))) add(hourOf(Date.parse(entry.time)), entry.account, 1);
  for (const row of parseRollup(existsSync(rollup) ? readFileSync(rollup, "utf8") : "")) add(row.hour, row.account, row.calls);
}
