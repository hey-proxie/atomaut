// a11ign/a11ign#3494, first slice: THE TRACE STORE -- one append-only record per event, keyed by row (and pull request, and repository).
//
// FOUR SOURCES TODAY, and each record says which: `source: "gh-ledger"` for one `gh` call (`gh-calls.ts`, #3516), `source: "transcript"` for a model turn (`message.usage` of a Claude transcript, or a request of a Codex reviewer session,
// `codex-turns.ts`, #3519, marked `harness: "codex"`), `source: "wake-ledger"` for the
// order the gate delivered, `source: "github"` for what GitHub saw of a row and its pull requests (`github-events.ts`, #3508). The platform-first reading (posted on #3494) found Claude Code's OpenTelemetry carries tokens, `cost_usd` and per-request duration, but
// it has no file exporter, needs a receiver the host does not run, and cannot reach a standing seat that is already running. So the transcript is the source and
// OTel records can be added later under another `source` without changing a reader.
//
// WHAT IS MEASURED AND WHAT IS INFERRED, because the two wear the same clothes in a report:
//   tokens        MEASURED: the API's own `usage` for the message.
//   costUsd       COMPUTED from `PRICES` when the turn is INGESTED, and again when a report READS it (`repriceEvents`): the stored value is a first reading, never the one printed. Checked against Claude Code's own `cost_usd` on one Haiku and one Sonnet 5.5 request (exact to 7 places); the Fable 5.1,
//                 Opus 5.5, Opus 5 and Sonnet 5 rows are the published rates, not checked. A model with no row costs `null`, never 0. The one Codex model with a row (`gpt-5.6-luna`, #4076) is matched by its exact name and carries the URL and date its rate was quoted from;
//                 any other Codex model stays `null`.
//   wallClockMs   INFERRED: the gap from the record before the message's first block to its last block. That record is the harness's (the tool's result, or an attachment stamped a
//                 few seconds after it), stamped AFTER the tool finished, so it is the model's own time and NOT the tool's: MEASURED on worker-3641 (a11ign/a11ign#3669), five
//                 tool calls of 365-524 s were followed by messages whose `wallClockMs` was 3-7 s. A turn that follows a slow tool does NOT read long. Named in `DEFINITIONS`.
//   toolMs        MEASURED when the message follows a tool call: from the last block of the message before it to the tool's result record. `null` when it does not follow one
//                 (an order, a prompt, the first record of a read with nothing carried), never 0. It is the stretch no turn's span holds, which is why it is a field of its own.
//   deliveryLagMs MEASURED when the ledger line pairs with the delivery: delivered - typed. `null` when it does not pair (never 0). It is the harness's lag, NOT the
//                 gate's deferral: how long a busy seat held an order before `wake` typed it was in no durable record (`wake-deferred` is rewritten every tick and holds
//                 only what is deferred NOW) until `wake-deferral-log` (#3510), which keeps each ENDED deferral and is read as `kind: deferral`.
//
// ONE API MESSAGE IS WRITTEN ONCE PER CONTENT BLOCK (measured: 23 assistant records were 8 message ids in one live transcript). A reader that sums every record
// double counts, so a turn is built per `message.id` from its LAST record, whose `output_tokens` is the final figure.
//
// IT READS `wakes-per-row.ts`'s PARSERS by import and edits nothing in it. `parseTranscript` returns wakes without their times of typing or their usage, so the
// transcript is walked here once more for the records this store needs; the wake record it yields is `isWake`'s, the same test.
import { existsSync } from "node:fs";
import { type Tokens, tokensOf } from "./tokens.ts";
import { COST_PRECISION, costOf, PRICES } from "./prices.ts";
import { type Rec, readRecords } from "../ticket-mode/outcomes/jsonl-records.ts";
import { subjectOfSession } from "../ticket-mode/outcomes/session-subject.ts";

// A turn's usage, split as it is priced, lives in `ticket-mode/outcomes/tokens.ts`, a leaf module that imports nothing, so ticket mode reads it without this module's row-mode imports (A11-430).
export { type Tokens, tokensOf };
// The price table and the formula live in `ticket-mode/outcomes/prices.ts`, a leaf (A11-430); `costOf` is the formula at the table. A transcript's records and a session's subject live in leaves beside it (ADR 0019 step 3). All stay importable from here.
export { costOf, PRICES, type Rec, readRecords, subjectOfSession };
import { attempt } from "../lib/attempt.ts";
import { GH_WRITE_VERBS } from "./store-m1.ts";
import type { TraceEvent, WakeOutcome } from "./store-m1.ts";
import { BACKSLASH_BYTE, GH_CALL_AFTER_ID, HOUR_CHARS, ID_PREFIX, LEDGER_READS, MS_PER_SECOND, NO_KEY, OUTCOME_QUIET_MS, QUOTE_BYTE, STORE_READ_CHUNK, WINDOW_SLACK_MS, callsWithin, eachLineOfFile, idOfLine, pricedTurn, pushTo, untoldTurns } from "./store-m2.ts";
import type { CostBy, CostRow, Duplicates } from "./store-m2.ts";
export { CLIENT_CACHE_READ_RATE, COST_BY, OUTCOME_QUIET_MS, SUMMARY_MATCH_MS, appendEvents, appendToStore, compactStore, eventsForRow, eventsOfDeferrals, measureCompactions, openStore, readStore, rewriteStore, withCompactionUsage } from "./store-m2.ts";
export type { CostBy, CostRow, Duplicates, RewriteStage, SummaryRequest } from "./store-m2.ts";
export { DEFINITIONS, NO_USAGE_RECORD, QUIET_MS, eventsOfTranscript, ghCommandsOf, repoWriteOf, repriceEvents, subjectOf, subjectsOf, touchesOf } from "./store-m1.ts";
export type { ToolCall, ToolRead, TraceEvent } from "./store-m1.ts";

// The order's subject: which row or pull request a ledger cause key is about

// Reading a transcript into events

// The store: one line per event id, idempotent

/** `openStore` for the light run: `unparsed` holds the ids it did not parse, which `appendToStore` treats as held and never supersedes. */
export function openStoreLight(path: string): { path: string; events: TraceEvent[]; at: Map<string, number>; unparsed: Set<string>; } {
  const { events, unparsed } = readStoreLight(path);
  return { path, events, at: new Map(events.map((event, position) => [event.id, position])), unparsed };
}

/**
 * The store as the clock's LIGHT ingest run needs it (A11-514): every event except the `gh_call` lines, which are parsed for their ids only. `gh_call` lines are 88% of the store (3.7 M of 4.2 M
 * lines on 2026-12-05), and a run that does not re-key them needs to know only that their ids are held: parsing them was most of the run's CPU and nearly all of its garbage. A line is a
 * `gh_call` only when its bytes say so right after the id (`{"id":"…","kind":"gh_call"`, the order `JSON.stringify` writes); any other line is parsed, so a writer with another key order costs
 * time, never an event. Reading runs and the hourly re-keying run use `readStore`.
 */
export function readStoreLight(path: string, chunkBytes: number = STORE_READ_CHUNK): { events: TraceEvent[]; unparsed: Set<string>; } {
  const unparsed = new Set<string>();
  if (!existsSync(path)) return { events: [], unparsed };
  const last = new Map<string, TraceEvent>();
  eachLineOfFile(path, (line) => {
    if (line.length === 0) return;
    if (line.subarray(0, ID_PREFIX.length).equals(ID_PREFIX)) {
      const close = line.indexOf(QUOTE_BYTE, ID_PREFIX.length);
      if (close !== -1 && !line.subarray(ID_PREFIX.length, close).includes(BACKSLASH_BYTE)
        && line.subarray(close + 1, close + 1 + GH_CALL_AFTER_ID.length).equals(GH_CALL_AFTER_ID)) {
        unparsed.add(line.toString("utf8", ID_PREFIX.length, close));
        return;
      }
    }
    const event = JSON.parse(line.toString("utf8"));
    last.delete(event.id);
    last.set(event.id, event);
  }, chunkBytes);
  return { events: [...last.values()], unparsed };
}

/**
 * The ids that appear on more than one line of a store file, and how many extra lines they hold: the count `readStore` hides, because it keeps the last copy of each id. It reads the file
 * in chunks and takes each line's id off its first bytes, never parsing a line into an event (the file is hundreds of megabytes and this runs on a clock). The unterminated end is a line a
 * writer is still writing, and is not counted. A missing file holds none.
 * @param path the store file to scan for ids on more than one line
 * @param chunkBytes a parameter so a test can make a line span chunks
 */
export function duplicateIds(path: string, chunkBytes: number = STORE_READ_CHUNK): Duplicates {
  const copies = new Map<string, number>();
  let lines = 0;
  if (existsSync(path)) {
    eachLineOfFile(path, (line, terminated) => {
      if (!terminated || line.length === 0) return;
      const id = idOfLine(line);
      lines += 1;
      copies.set(id, (copies.get(id) ?? 0) + 1);
    }, chunkBytes);
  }
  const ids = new Map([...copies].filter(([, count]) => count > 1));
  return { lines, distinct: copies.size, extra: lines - copies.size, ids };
}

/**
 * The turns of a store summed by `day` (UTC), `row`, `cause` or `session`: each turn ONCE (the caller read through `readStore`) and priced from `PRICES` at the call, never from the stored
 * `costUsd` (a stored value that disagrees is not the one summed). `usdAtClientRate` is the same turns with every cache-read token priced at `CLIENT_CACHE_READ_RATE`, so the two differ by
 * the cache-read tokens times the gap between that rate and the model's own. A turn with no price (or no tokens) is counted in `unpriced` and adds no dollars, which is not the same as free.
 * @returns the rows by key, and the total, in which a turn counts once however many rows it is on
 */
export function costBy(events: TraceEvent[], by: CostBy, since: number | null = null): { rows: CostRow[]; total: CostRow; } {
  const sum = (key: string): CostRow => ({ key, turns: 0, unpriced: 0, usd: 0, usdAtClientRate: 0 });
  const rows = new Map<string, CostRow>();
  const added = (row: CostRow, { usd, atClient }: { usd: number | null; atClient: number | null; }): CostRow => {
    if (usd === null || atClient === null) return { ...row, turns: row.turns + 1, unpriced: row.unpriced + 1 };
    return { ...row, turns: row.turns + 1, usd: row.usd + usd, usdAtClientRate: row.usdAtClientRate + atClient };
  };
  const early = (event: TraceEvent) => since !== null && event.at < since;
  const priced = events.filter((event) => event.kind === "turn" && !early(event)).map(pricedTurn);
  const total = priced.reduce(added, sum("total"));
  for (const one of priced) for (const key of costKeys(one.turn, by)) rows.set(key, added(rows.get(key) ?? sum(key), one));
  const settled = (row: CostRow): CostRow => ({ ...row, usd: Math.round(row.usd * COST_PRECISION) / COST_PRECISION, usdAtClientRate: Math.round(row.usdAtClientRate * COST_PRECISION) / COST_PRECISION });
  return { rows: [...rows.values()].map(settled).sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true })), total: settled(total) };
}

/** The keys a turn is reported under. A turn on SEVERAL rows (`rows`, `row` null) is under each of them, as `DEFINITIONS` says, so the rows of a `--by row` are not to be added. */
function costKeys(event: TraceEvent, by: CostBy): string[] {
  if (by === "day") return [new Date(event.at).toISOString().slice(0, "YYYY-MM-DD".length)];
  if (by === "session") return [event.session];
  if (by === "cause") return [event.cause ?? NO_KEY.cause];
  if (event.row !== null) return [`#${event.row}`];
  return event.rows && event.rows.length > 0 ? event.rows.map((row) => `#${row}`) : [NO_KEY.row];
}

const LEDGER_WRITES = new Set(["issue", "pr"].flatMap((noun) => [...GH_WRITE_VERBS, "create"].map((verb) => `${noun} ${verb}`)));

type Send = { from: string | null; at: number };

const SENT_BY = /^Sent to you by `([^`]+)`/;
const SENT_BY_UNKNOWN = /^Sent to you by a caller/;

/**
 * The `prompt:session` sends of the two logs (`prompt-session-direct`, `prompt-session-handoffs`): `from` the sender's session name, or `null` for a caller `prompt:session` could not name. A line of
 * the gate's own (an interruption notice) is no send, and a send to the sender's own session is not an escalation.
 * @param texts the contents of the log files
 */
export function sendsOfLogs(texts: string[]): Send[] {
  return texts.flatMap((text) => text.split("\n")).flatMap(sendsOfLine);
}

function sendsOfLine(line: string): Send[] {
  const parsed = attempt(() => JSON.parse(line));
  if (!parsed.ok || typeof parsed.value?.session !== "string") return [];
  const record = parsed.value;
  const { from, at } = senderOf(record);
  return from !== undefined && typeof at === "number" && from !== record.session ? [{ from, at }] : [];
}

/** Who sent a logged `record` and when, from either log's shape; `from` is `undefined` for a line that is no send. */
function senderOf(record: any): { from: string | null | undefined; at: unknown; } {
  if ("sender" in record) return { from: typeof record.sender === "string" && record.sender !== "" ? record.sender : null, at: record.sentAt };
  if (typeof record.prompt !== "string") return { from: undefined, at: undefined };
  return { from: SENT_BY.exec(record.prompt)?.[1] ?? (SENT_BY_UNKNOWN.test(record.prompt) ? null : undefined), at: record.queuedAt };
}

/** The UTC hour of a time, as the ledger's rollup writes it (`2026-10-08T13`). */
export const hourOf = (ms: number) => new Date(ms).toISOString().slice(0, HOUR_CHARS);
const MS_PER_HOUR_OF = 60 * 60 * 1000;

/**
 * The hours the ledger's own count does NOT show the store short of, per ACCOUNT: for each account with a call in the hour, in the store or in the ledger, the ledger has a count for it (the
 * lines still in the file plus `.hourly`, what a trim dropped) and the store holds at least that many. That can prove a shortfall and cannot prove completeness: an hour the store has an
 * account's calls in and the ledger has no count for is short of proof (the file was trimmed before the rollup existed: a small ledger's three lines had vouched for an hour of 696 calls
 * of two other accounts), and a gap INSIDE an hour whose count is met by a surplus elsewhere in it is not seen (measured, 2026-10-09T04: 3,997 stored against 2,315 counted, one ten-minute
 * bucket holding 119 calls against some 900 in the others). `wakeOutcomes` sets the turn's own `gh` commands against the ledger for that.
 * @param seams the ledger's own counts and the store's events the shortfall is judged against
 * @param seams.ledgerCalls calls per `<hour>\t<account>`, from the ledger files and their rollups
 * @param seams.events the store's events, whose `gh_call` lines are the store's own count of calls
 */
export function countedHours({ ledgerCalls, events }: { ledgerCalls: Map<string, number>; events: TraceEvent[]; }): Set<string> {
  const stored = callsPerHourAndAccount(events);
  const hours = new Set([...ledgerCalls.keys(), ...stored.keys()].map((key) => key.split("\t")[0]));
  const short = new Set([...stored].filter(([key, calls]) => calls > 0 && !ledgerCalls.has(key)).map(([key]) => key.split("\t")[0]));
  for (const [key, calls] of ledgerCalls) if ((stored.get(key) ?? 0) < calls) short.add(key.split("\t")[0]);
  return new Set([...hours].filter((hour) => !short.has(hour)));
}

function callsPerHourAndAccount(events: TraceEvent[]): Map<string, number> {
  const calls: Map<string, number> = new Map();
  const nameOfHour = rememberedHourNames();
  for (const event of events) {
    if (event.kind === "gh_call") addCall(calls, `${nameOfHour(event.at)}\t${event.account}`);
  }
  return calls;
}

const addCall = (calls: Map<string, number>, key: string) => calls.set(key, (calls.get(key) ?? 0) + 1);

/** `hourOf`, computed once per distinct hour and not once per call: four million calls made it 22 s of every ingest run (A11-514). */
function rememberedHourNames(): (ms: number) => string {
  const hourNames: Map<number, string> = new Map();
  return (ms) => {
    const bucket = Math.floor(ms / MS_PER_HOUR_OF);
    let hour = hourNames.get(bucket);
    if (hour === undefined) hourNames.set(bucket, (hour = hourOf(ms)));
    return hour;
  };
}

/**
 * The wake events whose `outcome` or `runId` is to change, as corrected copies for `appendToStore`. A wake with a told outcome is left; one that is `null` is asked again (the ledger may be whole
 * by now); one whose window is still open and has not written is left ABSENT, so each wake is rewritten once, when it settles. `wrote` is final at once: a later turn cannot undo it.
 * @param seams the wake events, the sends known from the logs, how whole the ledger is and the current time
 * @param seams.events the store's events, in which the wakes, their turns and their `gh` calls sit
 * @param seams.sends see {@link sendsOfLogs}
 * @param seams.readable whether the ledger is whole for the whole of `[from, to]` (see {@link countedHours})
 * @param seams.now the current time in ms, against which a wake's last turn is judged young or settled
 */
export function wakeOutcomes({ events, sends, readable, now }: { events: TraceEvent[]; sends: Send[]; readable: (from: number, to: number) => boolean; now: number; }): TraceEvent[] {
  const turnsOfWake: Map<string, TraceEvent[]> = new Map();
  const callsOf: Map<string, TraceEvent[]> = new Map();
  const wakesOf: Map<string, TraceEvent[]> = new Map();
  for (const event of events) {
    if (event.kind === "turn" && event.wakeId) pushTo(turnsOfWake, event.wakeId, event);
    else if (event.kind === "gh_call" && event.sessionId) pushTo(callsOf, event.sessionId, event);
    else if (event.kind === "wake") pushTo(wakesOf, event.session, event);
  }
  const corrected: TraceEvent[] = [];
  for (const wakes of wakesOf.values()) {
    wakes.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
    wakes.forEach((wake, index) => {
      const copy = correctedWake(wake, wakes[index + 1], { turnsOfWake, callsOf, sends, readable, now });
      if (copy !== null) corrected.push(copy);
    });
  }
  return corrected;
}

/** What `wakeOutcomes` reads to rule on one wake. */
type Evidence = { turnsOfWake: Map<string, TraceEvent[]>; callsOf: Map<string, TraceEvent[]>; sends: Send[]; readable: (from: number, to: number) => boolean; now: number; };

/** The corrected copy of `wake`, whose session's next wake is `next`, or `null` when `evidence` changes nothing yet. */
function correctedWake(wake: TraceEvent, next: TraceEvent | undefined, evidence: Evidence): TraceEvent | null {
  const turns = untoldTurns(wake, evidence.turnsOfWake);
  if (turns === null) return null;
  const outcome = outcomeOfWake({ wake, next, turns }, evidence);
  if (outcome === undefined) return null;
  const runId = turns[0].transcript ?? null;
  return wake.outcome !== outcome || wake.runId !== runId ? { ...wake, outcome, runId } : null;
}

function outcomeOfWake({ wake, next, turns }: { wake: TraceEvent; next: TraceEvent | undefined; turns: TraceEvent[]; }, { callsOf, sends, readable, now }: Evidence): WakeOutcome | null | undefined {
  const lastTurnAt = turns[turns.length - 1].at;
  const from = Math.floor(wake.at / MS_PER_SECOND) * MS_PER_SECOND;
  const to = Math.min(lastTurnAt + WINDOW_SLACK_MS, next?.at ?? Number.POSITIVE_INFINITY);
  const calls = callsWithin(turns, callsOf, { from, to });
  if (calls.some(isLedgerWrite) || turns.some(changedSomething)) return "wrote";
  if (next === undefined && now - lastTurnAt < OUTCOME_QUIET_MS) return undefined;
  if (!readable(from, to) || isUnaccounted(turns, calls)) return null;
  return unwrittenOutcome(wake.session, sends.filter((send) => send.at >= from && send.at <= to));
}

const isLedgerWrite = (call: TraceEvent) => LEDGER_WRITES.has(call.command ?? "") && call.exit === 0;

const changedSomething = (turn: TraceEvent) => (turn.touchedRows?.length ?? 0) + (turn.touchedPrs?.length ?? 0) > 0 || turn.repoWrite === true;

/** Whether `turns` or their ledger `calls` leave room for a write nobody saw. */
function isUnaccounted(turns: TraceEvent[], calls: TraceEvent[]): boolean {
  const issued = turns.reduce((sum, turn) => sum + (turn.ghCommands ?? 0), 0);
  return turns.some((turn) => turn.repoWrite === undefined || turn.ghCommands === undefined || !turn.transcript)
    || (issued > 0 && calls.length === 0) || calls.some((call) => !LEDGER_READS.has(call.command ?? "") && !isLedgerWrite(call));
}

/** The outcome of a wake of `session` that wrote nothing, from what was `sent` in its window. */
function unwrittenOutcome(session: string, sent: Send[]): WakeOutcome | null {
  if (sent.some((send) => send.from === session)) return "escalated";
  return sent.some((send) => send.from === null) ? null : "no-op";
}

export type OutcomeRow = { cause: string; wakes: number; wrote: number; noOp: number; escalated: number; null: number; unsettled: number };

/** The split of the wakes in `[from, to)` by cause. An outcome that is `null` or ABSENT counts as `null`: both are "not told", which is the line a reader must not mistake for `no-op`; `unsettled` is the absent ones, a part of `null`. */
export function outcomeSplit({ events, window }: { events: TraceEvent[]; window: { from: number; to: number; }; }): { window: { from: number; to: number; }; total: OutcomeRow; byCause: OutcomeRow[]; } {
  const total = emptyOutcomeRow("all causes");
  const byCause: Map<string, OutcomeRow> = new Map();
  for (const event of events) {
    if (event.kind !== "wake" || event.at < window.from || event.at >= window.to) continue;
    countOutcome(event, [causeRowOf(byCause, event.cause ?? "(no cause)"), total]);
  }
  return { window, total, byCause: [...byCause.values()].sort((a, b) => b.wakes - a.wakes || a.cause.localeCompare(b.cause)) };
}

const emptyOutcomeRow = (cause: string): OutcomeRow => ({ cause, wakes: 0, wrote: 0, noOp: 0, escalated: 0, null: 0, unsettled: 0 });

function causeRowOf(byCause: Map<string, OutcomeRow>, cause: string): OutcomeRow {
  const row = byCause.get(cause) ?? emptyOutcomeRow(cause);
  byCause.set(cause, row);
  return row;
}

function countOutcome(wake: TraceEvent, rows: OutcomeRow[]) {
  const field = wake.outcome === "wrote" ? "wrote" : wake.outcome === "no-op" ? "noOp" : wake.outcome === "escalated" ? "escalated" : "null";
  for (const into of rows) {
    into.wakes += 1;
    into[field] += 1;
  }
  if (wake.outcome === undefined) for (const into of rows) into.unsettled += 1;
}
