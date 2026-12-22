/**
 * Split out of `src/trace/trace.ts` so every part stays within 500 lines (max-lines burndown, module 50 declarations).,Moved: ByteMeter, CODEX_DEPTH, COST_DECIMALS, DeferralsReport, GITHUB_DETAIL, IngestBound, IngestReport, MS_PER_HOUR, MS_PER_SECOND, NEWLINE, OutcomesReport, READERS, REKEY_EVERY_MS, SECONDS_PER_MINUTE, SETTLE_AFTER_MS, SHORT_SHA, ServedTally, TranscriptCounts, addLedgerCalls, addServedWake, clock, costReport, countTranscript, githubDetail, ingest, ingestDeferralLog, ingestDeferrals, ingestRun, ingestTranscript, ingestTranscripts, isServedRecord, isoSeconds, ledgerCallsPerHour, ledgerReports, line, readDeferralLog, readIntoAndClose, readRange, readServedFile, readServedLine, readTranscript, servedWakeEvents, settleWakeOutcomes, statOrNull, subjectsOf, tickHealthFooter, tokenLine, transcriptsAt, transcriptsSince, turnDetail. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync,
} from "node:fs";
import { join } from "node:path";
import { parseDeferralLog } from "../deferral-log.ts";
import { parseLedger as parseGhLedger, parseRollup, rollupPathOf } from "../gh-ledger.ts";
import { eventsOfCodexSession } from "./codex-turns.ts";
import { TICK_COST_FILE, tickHealthLine, tickHealthOf } from "../work-tick-health.ts";
import { ingestGhCalls } from "./gh-calls.ts";
import {
  fingerprint, HEAD_BYTES, loadState, planRead, saveState, stateFileFor,
} from "./ingest-state.ts";
import type { Carry, FileState, IngestState } from "./ingest-state.ts";
import type { GhCallsReport } from "./gh-calls.ts";
import {
  appendToStore, CLIENT_CACHE_READ_RATE, eventsForRow, eventsOfDeferrals, eventsOfTranscript,
  hourOf, openStore, openStoreLight, readStore, repriceEvents, subjectOf, sendsOfLogs,
  subjectsOf as subjectsOfKey, wakeOutcomes, countedHours, withCompactionUsage,
} from "./store.ts";
import type { Dirent, Stats } from "node:fs";
import type { LedgerEntry } from "../wakes-per-row.ts";
import type { CostBy, CostRow, Tokens, TraceEvent } from "./store.ts";
import { attempt } from "../lib/attempt.ts";

export const MS_PER_SECOND = 1000;

export const MS_PER_HOUR = 60 * 60 * MS_PER_SECOND;

const SECONDS_PER_MINUTE = 60;

export const COST_DECIMALS = 4;

const SHORT_SHA = 7;

const NEWLINE = 0x0a;

const CODEX_DEPTH = 3; // sessions/<year>/<month>/<day>/rollout-*.jsonl

export type IngestReport = { read: number; codexRead: number; unchanged: number; bytesRead: number; unreadableLines: number; failed: string[]; reread: string[]; heldBack: number; added: number;
  coldStart: string | null; firstRunAt: number; firstRunSince: number; ghCalls?: GhCallsReport; deferrals?: DeferralsReport; outcomes?: OutcomesReport; };

/** The two kinds of session file, and how each is read: a Codex session has no wake, no ledger line and no message held back. */
const READERS = {
  claude: ({ text, file, ledger, rowRepo, carry, now }: Parameters<typeof eventsOfTranscript>[0]) => eventsOfTranscript({ text, file, ledger, rowRepo, carry, now }),
  codex: ({ text, file, rowRepo, carry }: Parameters<typeof eventsOfCodexSession>[0]) => ({ ...eventsOfCodexSession({ text, file, rowRepo, carry }), held: 0, settleAt: null, namedLate: false }),
};

/** How often a run re-keys the stored `gh` calls, and so rewrites the store, and checks it for duplicate ids (A11-514): hourly, not on every five-minute run. */
export const REKEY_EVERY_MS = MS_PER_HOUR;

type OutcomesReport = { settled: number; wrote: number; noOp: number; escalated: number; unknown: number; countedHours: number; pending: number; failed: string[]; };

/**
 * A batch of outcomes is written when the oldest wake that can be settled is this old. A supersede rewrites the whole store (`rewriteStore`, 400+ MB), so settling each wake as its window
 * closes would rewrite it on nearly every five-minute run; once per batch, and every wake that can be settled goes in it.
 */
export const SETTLE_AFTER_MS = 3 * MS_PER_HOUR;

export type DeferralsReport = { read: number; unchanged: number; absent: string[]; failed: string[]; spans: number; reread: string[]; added: number; };

const GITHUB_DETAIL: Record<string, (event: TraceEvent) => string> = {
  filed: (event) => `FILED   row #${event.row} by ${event.actor}`,
  opened: (event) => `OPENED  pull request #${event.pr} by ${event.actor}`,
  claimed: (event) => `CLAIMED by ${event.claimant}`,
  released: (event) => `RELEASED by ${event.claimant}`,
  labeled: (event) => `LABEL   + ${event.name} by ${event.actor}`,
  unlabeled: (event) => `LABEL   - ${event.name} by ${event.actor}`,
  ready_for_review: (event) => `READY   for review by ${event.actor}`,
  reviewed: (event) => `REVIEW  ${event.state} by ${event.actor} at head ${event.headSha?.slice(0, SHORT_SHA)}`,
  head_moved: (event) => `HEAD    ${event.headSha?.slice(0, SHORT_SHA)}`,
  ci_run: (event) => `CI      ${event.name} ${event.state ?? event.status}${event.completedAt ? ` in ${clock(Math.max(0, event.completedAt - (event.startedAt ?? event.completedAt)))}` : ""} at head ${event.headSha?.slice(0, SHORT_SHA)}`,
  added_to_merge_queue: (event) => `QUEUED  by ${event.actor}`,
  removed_from_merge_queue: (event) => `DEQUEUED (${event.outcome})`,
  merged: (event) => `MERGED  by ${event.actor}`,
  closed: (event) => `CLOSED  ${event.row === null ? `pull request #${event.pr}` : `row #${event.row}`} by ${event.actor}`,
};

/** The table `trace cost` prints, its first line naming how the sum was read. */
export function costReport({ rows, total }: { rows: CostRow[]; total: CostRow; }, { by, since, store, events }: { by: CostBy; since: number | null; store: string; events: number; }): string[] {
  const usd = (value: number) => value.toFixed(COST_DECIMALS);
  const primary = "usd (PRICES)";
  const client = `usd (cache reads at $${CLIENT_CACHE_READ_RATE.toFixed(2)}/M)`;
  const table = [[by, "turns", "unpriced", primary, client], ...[...rows, total].map((row) => [row.key, String(row.turns), String(row.unpriced), usd(row.usd), usd(row.usdAtClientRate)])];
  const widths = table[0].map((_, column) => Math.max(...table.map((cells) => cells[column].length)));
  const layout = (cells: string[]) => cells.map((cell, column) => (column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]))).join("  ");
  return [`cost by ${by}: read through readStore, repriced from PRICES (the stored costUsd is not summed)`,
    `store: ${store}; ${events} events, one line per id; ${since === null ? "from the start of the store" : `since ${new Date(since).toISOString()}`}`,
    `"${primary}" is the primary reading, every turn priced at its model's cache-read rate in PRICES; "${client}" reprices the same turns with every cache-read token at $${CLIENT_CACHE_READ_RATE.toFixed(2)}/M, `
    + "which is how Claude Code's own cost display reads them, so the two differ by the cache-read tokens times the gap between $0.20 and the model's own rate",
    "unpriced: turns of a model with no price in PRICES, counted and not dollared (not free)",
    ...(by === "row" ? ["a turn on several rows is under each of them, so the rows are not to be added; the total counts it once"] : []),
    "", ...table.map(layout)];
}

/**
 * The events of each subject of a number: one per row it names (that row's events and its pull requests'), or the pull request alone when it closes none.
 */
export function subjectsOf({ rows, prs, number, events: stored }: { rows: number[]; prs: number[]; number: number; events: TraceEvent[]; }) {
  const events = repriceEvents(stored);
  return rows.length > 0 ? rows.map((row) => ({ title: `row #${row}`, found: eventsForRow(events, { rows: [row], prs }) })) : [{ title: `pull request #${number}`, found: events }];
}

/**
 * One run's ingest half: open the store (the one read of it), load the state, ingest the transcripts and then the `gh` call ledgers (whose calls are keyed to the turns just read), and save the
 * state once the events are in. The state is saved even when a file failed, because the files that did not fail were read.
 * `readEvents` is a parameter so a test can count the reads of the store.
 */
export function ingestTranscripts({ root, codexRoot = null, since, ledger, rowRepo, storePath, ghLedgers = [], deferralLogs = [], promptLogs = [], servedLogs = [], now = Date.now(), light = false }: { root: string; codexRoot?: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers?: string[]; deferralLogs?: string[]; promptLogs?: string[]; servedLogs?: string[]; now?: number; light?: boolean; }, readEvents: (path: string) => TraceEvent[] = readStore) {
  return ingestRun({ root, codexRoot, since, ledger, rowRepo, storePath, ghLedgers, deferralLogs, promptLogs, servedLogs, now, light, readEvents });
}

type IngestBound = Readonly<{ root: string; codexRoot: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers: string[]; deferralLogs: string[]; promptLogs: string[]; servedLogs: string[]; now: number; light: boolean; readEvents: (path: string) => TraceEvent[]; }>;

function ingestRun(bound: IngestBound) {
  const statePath = stateFileFor(bound.storePath);
  const { state, coldStart } = loadState({ statePath, storePath: bound.storePath, now: bound.now, since: bound.since });
  const rekey = bound.now - (state.lastRekeyAt ?? 0) >= REKEY_EVERY_MS;
  // A LIGHT run (the clock's `--ingest`, A11-514) between two re-keying runs reads the `gh_call` lines for their ids only; every other caller, and the hourly run, reads the whole store.
  const lightRun = bound.light && !rekey;
  const store = lightRun ? openStoreLight(bound.storePath) : openStore(bound.storePath, bound.readEvents);
  const { state: afterTranscripts, ...report } = ingest({ root: bound.root, codexRoot: bound.codexRoot, since: bound.since, ledger: bound.ledger, rowRepo: bound.rowRepo, store, state, coldStart, now: bound.now });
  const { calls, deferrals, outcomes } = ledgerReports({ bound, store, rekey, afterTranscripts, lightRun });
  saveState(statePath, { ...(deferrals?.state ?? calls?.state ?? afterTranscripts), storeBytes: existsSync(bound.storePath) ? statSync(bound.storePath).size : 0 });
  return { store, report: { ...report, rekeyed: rekey, light: lightRun, ...(calls ? { ghCalls: calls.report } : {}), ...(deferrals ? { deferrals: deferrals.report } : {}), ...(outcomes ? { outcomes } : {}) } };
}

function ledgerReports({ bound, store, rekey, afterTranscripts, lightRun }: { bound: IngestBound; store: ReturnType<typeof openStore>; rekey: boolean; afterTranscripts: IngestState; lightRun: boolean; }) {
  const calls = bound.ghLedgers.length > 0 ? ingestGhCalls({ ledgers: bound.ghLedgers, store, state: rekey ? { ...afterTranscripts, lastRekeyAt: bound.now } : afterTranscripts, now: bound.now, rekey }) : null;
  const deferrals = bound.deferralLogs.length > 0 ? ingestDeferrals({ logs: bound.deferralLogs, rowRepo: bound.rowRepo, store, state: calls?.state ?? afterTranscripts, now: bound.now }) : null;
  // After the ledgers, because a wake's outcome is read from the calls just keyed; before the state is saved, so the one rewrite of the store is stamped with it.
  const outcomes = bound.ghLedgers.length > 0 || bound.servedLogs.length > 0 ? settleWakeOutcomes({ store, ghLedgers: bound.ghLedgers, promptLogs: bound.promptLogs, servedLogs: bound.servedLogs, now: bound.now, light: lightRun }) : null;
  return { calls, deferrals, outcomes };
}

/**
 * Ingest the gate's deferral logs (`deferral-log.ts`) INCREMENTALLY, through the same state as the transcripts (#3526): only the bytes a log gained are read, and a log that shrank or whose first
 * bytes changed is read again from byte 0 and SAID. One event per span, appended to the open store as ONE batch; the state is the caller's to save AFTER that append. A log that does not exist
 * (a host whose gate has not ticked since #3510) is listed as absent, never as empty.
 */
export function ingestDeferrals({ logs, rowRepo, store, state, now }: { logs: string[]; rowRepo: string; store: ReturnType<typeof openStore>; state: IngestState; now: number; }): { report: DeferralsReport; state: IngestState; } {
  const files = { ...state.files };
  const report: DeferralsReport = { read: 0, unchanged: 0, absent: [], failed: [], spans: 0, reread: [], added: 0 };
  const batch: TraceEvent[] = [];
  for (const file of logs) {
    if (!existsSync(file)) {
      report.absent.push(file);
      continue;
    }
    try {
      const next = ingestDeferralLog({ file, entry: state.files[file], now }, { rowRepo, batch, report });
      files[file] = next ?? files[file];
    } catch (cause) {
      report.failed.push(`${file}: ${(cause as Error).message}`);
    }
  }
  report.added = appendToStore(store, batch).added;
  return { report, state: { ...state, files } };
}

function ingestDeferralLog(asked: Parameters<typeof readDeferralLog>[0], { rowRepo, batch, report }: { rowRepo: string; batch: TraceEvent[]; report: DeferralsReport; }): FileState | null {
  const done = readDeferralLog(asked);
  if (!done) {
    Object.assign(report, { unchanged: report.unchanged + 1 });
    return null;
  }
  batch.push(...eventsOfDeferrals(done.spans, rowRepo));
  Object.assign(report, { read: report.read + 1, spans: report.spans + done.spans.length });
  if (done.reread) report.reread.push(`${asked.file}: ${done.reread}`);
  return done.next;
}

/**
 * The whole lines of a deferral log from where the state says to, or `null` when the file has not changed. The gate appends whole lines in one write, so a half line (a write caught
 * mid-way) is left for the next run by reading only up to the last newline; a line that does not parse THROWS, which fails the file (listed, state unmoved) and never skips it.
 */
function readDeferralLog({ file, entry, now }: { file: string; entry: FileState | undefined; now: number; }) {
  const stat = statSync(file);
  const bytes = readFileSync(file);
  const plan = planRead({ entry, stat: { size: bytes.length, mtimeMs: stat.mtimeMs }, now, headMatches: () => !entry || fingerprint(bytes.subarray(0, entry.headBytes)) === entry.headHash });
  if (plan.action === "skip") return null;
  const start = plan.action === "resume" && entry ? entry.offset : 0;
  const text = bytes.subarray(start, bytes.lastIndexOf(NEWLINE) + 1).toString("utf8");
  const consumed = Buffer.byteLength(text);
  const head = start === 0 ? bytes.subarray(0, Math.min(HEAD_BYTES, consumed)) : null;
  const next: FileState = {
    offset: start + consumed, size: bytes.length, mtimeMs: stat.mtimeMs, firstReadAt: entry?.firstReadAt ?? now, settleAt: null, carry: { session: null, owner: null, lastAt: null, used: [] },
    headBytes: head ? head.length : (entry?.headBytes ?? 0), headHash: head ? fingerprint(head) : (entry?.headHash ?? fingerprint(Buffer.alloc(0))),
  };
  return { spans: parseDeferralLog(text, file), next, reread: plan.reason };
}

/**
 * Ingest the transcripts modified since `since` that gained bytes since the state last saw them. Their events are appended to the open store as ONE batch, and the
 * state returned is to be saved AFTER that append: a run killed in between leaves a state older than the store, which costs a re-read and no more. A file that cannot
 * be read is listed, never skipped quietly.
 */
export function ingest({ root, codexRoot = null, since, ledger, rowRepo, store, state, coldStart = null, now = Date.now() }: {
        root: string; codexRoot?: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; store: ReturnType<typeof openStore>;
        state: IngestState; coldStart?: string | null; now?: number;
    }): IngestReport & { state: IngestState; } {
  const meter = new ByteMeter();
  const files = { ...state.files };
  const batch: TraceEvent[] = [];
  const failed: string[] = [];
  const reread: string[] = [];
  const counts = { read: 0, unchanged: 0, unreadableLines: 0, heldBack: 0, codexRead: 0 };
  const sources = [{ kind: "claude" as const, files: transcriptsSince(root, since, 1) },
    ...(codexRoot && existsSync(codexRoot) ? [{ kind: "codex" as const, files: transcriptsSince(codexRoot, since, CODEX_DEPTH) }] : [])];
  for (const { kind, file, stat } of sources.flatMap((source) => source.files.map((found) => ({ kind: source.kind, ...found })))) {
    try {
      const next = ingestTranscript({ file, kind, stat, entry: state.files[file], ledger, rowRepo, now }, { meter, batch, reread, counts });
      files[file] = next ?? files[file];
    } catch (cause) {
      failed.push(`${file}: ${(cause as Error).message}`);
    }
  }
  const { added } = appendToStore(store, withCompactionUsage(batch, store.events));
  return { ...counts, bytesRead: meter.bytes, failed, reread, added, coldStart, firstRunAt: state.firstRunAt, firstRunSince: state.firstRunSince, state: { ...state, files } };
}

type TranscriptCounts = { read: number; unchanged: number; unreadableLines: number; heldBack: number; codexRead: number; };

function ingestTranscript(asked: Parameters<typeof readTranscript>[0], { meter, batch, reread, counts }: { meter: ByteMeter; batch: TraceEvent[]; reread: string[]; counts: TranscriptCounts; }): FileState | null {
  const done = readTranscript(asked, meter);
  if (!done) {
    Object.assign(counts, { unchanged: counts.unchanged + 1 });
    return null;
  }
  for (const event of done.result.events) batch.push(event);
  countTranscript(counts, asked.kind, done.result);
  if (done.reread) reread.push(done.reread);
  return done.next;
}

function countTranscript(counts: TranscriptCounts, kind: keyof typeof READERS, result: ReturnType<typeof eventsOfTranscript>) {
  const codexRead = counts.codexRead + (kind === "codex" ? 1 : 0);
  Object.assign(counts, { unreadableLines: counts.unreadableLines + result.unreadable, heldBack: counts.heldBack + result.held, read: counts.read + 1, codexRead });
}

/**
 * The `.jsonl` files exactly `depth` directories under `root`, modified since `since`. Claude Code keeps a session at `projects/<project>/<id>.jsonl` (depth 1, and its
 * `<id>/subagents/` files, deeper, are not read); Codex at `sessions/<year>/<month>/<day>/rollout-*.jsonl` (depth 3).
 */
function transcriptsSince(root: string, since: number, depth: number): { file: string; stat: Stats; }[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => transcriptsAt(entry, { path: join(root, entry.name), since, depth }));
}

function transcriptsAt(entry: Dirent, { path, since, depth }: { path: string; since: number; depth: number; }): { file: string; stat: Stats; }[] {
  if (depth > 0 && entry.isDirectory()) return transcriptsSince(path, since, depth - 1);
  if (depth !== 0 || !entry.name.endsWith(".jsonl")) return [];
  const stat = statOrNull(path);
  return stat && stat.mtimeMs >= since ? [{ file: path, stat }] : [];
}

/** A file that vanished between the listing and the stat is not a transcript to read; any other failure is real and throws. */
function statOrNull(path: string) {
  try {
    return statSync(path);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw cause;
  }
}

/**
 * Read one transcript from where the state says to, and say what the state becomes: `null` when nothing is to be read. A transcript the state cannot be trusted for
 * is read from byte 0 and `reread` says why.
 */
function readTranscript({ file, kind, stat, entry, ledger, rowRepo, now }: {
        file: string; kind: keyof typeof READERS; stat: { size: number; mtimeMs: number; }; entry: FileState | undefined; ledger: LedgerEntry[];
        rowRepo: string; now: number;
    }, meter: ByteMeter) {
  const headMatches = () => !entry || fingerprint(readRange(file, 0, entry.headBytes, meter)) === entry.headHash;
  const plan = planRead({ entry, stat, now, headMatches });
  if (plan.action === "skip") return null;
  const readFrom = (start: number, carry: Carry | null) => {
    const bytes = readRange(file, start, stat.size, meter);
    return { bytes, start, result: (READERS[kind] as (input: Parameters<typeof eventsOfTranscript>[0]) => ReturnType<typeof eventsOfTranscript>)({ text: bytes.toString("utf8"), file, ledger, rowRepo, carry, now }) };
  };
  let reread = plan.reason;
  let pass = plan.action === "resume" && entry ? readFrom(entry.offset, entry.carry) : readFrom(0, null);
  if (pass.result.namedLate) { // the order that names the session came after turns already read under `unnamed:`
    reread = "its session was named by an order after turns it had already read";
    pass = readFrom(0, null);
  }
  const { bytes, start, result } = pass;
  const head = start === 0 ? bytes.subarray(0, Math.min(HEAD_BYTES, result.consumed)) : null;
  return { result, reread: reread ? `${file}: ${reread}` : null, next: {
    offset: start + result.consumed, size: stat.size, mtimeMs: stat.mtimeMs, firstReadAt: entry?.firstReadAt ?? now, settleAt: result.settleAt, carry: result.carry,
    headBytes: head ? head.length : (entry?.headBytes ?? 0), headHash: head ? fingerprint(head) : (entry?.headHash ?? fingerprint(Buffer.alloc(0))),
  } as FileState };
}

/** Read `[start, end)` of a file, counting what was read: the report says how many bytes a run touched, so "only what changed" is a measurement. */
function readRange(file: string, start: number, end: number, meter: ByteMeter) {
  const buffer = Buffer.alloc(Math.max(0, end - start));
  readIntoAndClose(openSync(file, "r"), buffer, start);
  meter.add(buffer.length);
  return buffer;
}

function readIntoAndClose(descriptor: number, buffer: Buffer, start: number) {
  try {
    readSync(descriptor, buffer, 0, buffer.length, start);
  } finally {
    closeSync(descriptor);
  }
}

/** The bytes an ingest has read from transcripts, counted as each range is read. */
class ByteMeter {
  #bytes = 0;

  add(bytes: number): void {
    this.#bytes += bytes;
  }

  get bytes(): number {
    return this.#bytes;
  }
}

/**
 * Put `outcome` and `runId` on the wake events the store has settled (agent-org#487), as ONE write per batch (`appendToStore` supersedes each wake it changes, and a supersede rewrites the
 * store: see {@link SETTLE_AFTER_MS}). A source that cannot be read leaves every wake as it was: a wake is never told from the sources that did read. An unreadable `gh` ledger is the
 * `ghCalls` report's failure and is not counted twice; an unreadable `prompt:session` log is this report's. A host with no ledger file at all writes nothing.
 */
export function settleWakeOutcomes({ store, ghLedgers, promptLogs, servedLogs = [], now, light = false }: { store: ReturnType<typeof openStore>; ghLedgers: string[]; promptLogs: string[]; servedLogs?: string[]; now: number; light?: boolean; }): OutcomesReport {
  const report: OutcomesReport = { settled: 0, wrote: 0, noOp: 0, escalated: 0, unknown: 0, countedHours: 0, pending: 0, failed: [] };
  // A WAKE A RUN SERVED HAS NO TRANSCRIPT, so no seat's turns made an event for it: its own record is the event, and its outcome is TOLD (the decision was posted), not inferred.
  // Written before the sources below are asked, because nothing below can tell it anything: a host with no `gh` ledger still has served wakes.
  const serving = servedWakeEvents({ files: servedLogs, held: store.at });
  report.failed.push(...serving.failed);
  appendToStore(store, serving.events);
  report.settled += serving.events.length;
  report.wrote += serving.events.length;
  // A light run holds no `gh_call` event, which a wake's outcome is read from: the hourly full run settles them, and they are written in 3-hour batches anyway (`SETTLE_AFTER_MS`).
  if (light) return report;
  if (!ghLedgers.some((file) => existsSync(file))) return report; // a host that has had no ledger has nothing to tell from: the wakes stay as they are, absent, and print under `null`
  const prompted = attempt(() => sendsOfLogs(promptLogs.filter((file) => existsSync(file)).map((file) => readFileSync(file, "utf8"))));
  if (!prompted.ok) return { ...report, failed: [`wake outcomes not derived, a prompt:session log cannot be read: ${(prompted.error as Error).message}`] };
  const hours = attempt(() => countedHours({ ledgerCalls: ledgerCallsPerHour(ghLedgers), events: store.events }));
  if (!hours.ok) return report;
  const counted = hours.value;
  const readable = (from: number, to: number) => {
    if (!Number.isFinite(from) || !Number.isFinite(to)) return false; // a span with no end is not a span the ledger can be whole for, and its scan would not end
    for (let hour = Math.floor(from / MS_PER_HOUR) * MS_PER_HOUR; hour <= to; hour += MS_PER_HOUR) if (!counted.has(hourOf(hour))) return false;
    return true;
  };
  const corrected = wakeOutcomes({ events: store.events, sends: prompted.value, readable, now });
  report.countedHours = counted.size;
  report.pending = corrected.length;
  if (corrected.length === 0 || Math.min(...corrected.map((wake) => wake.at)) > now - SETTLE_AFTER_MS) return report;
  // A wake a seat served says so (agent-org#904), where its outcome is written: a seat's wake settled before this carries no `servedBy`, which says nothing and is counted as neither.
  appendToStore(store, corrected.map((wake) => ({ ...wake, servedBy: "seat" } as TraceEvent)));
  for (const wake of corrected) {
    report.settled += 1;
    if (wake.outcome === "wrote") report.wrote += 1;
    else if (wake.outcome === "no-op") report.noOp += 1;
    else if (wake.outcome === "escalated") report.escalated += 1;
    else report.unknown += 1;
  }
  return report;
}

/**
 * The wake events of the wakes a run served (agent-org#904): one per line of the `served-by-run` files `serve-by-run.ts` appends to, `servedBy: "run"` with the run's id and the
 * outcome the run told (`wrote`). The id is `wake:<session>:<at>`, as a seat's is, so a line read twice is the same event and the store holds it once; one the store already
 * holds (`held`, its id index) is not built again. A line that is not a record is listed in `failed` by file and skipped, and a file that cannot be read is listed and the rest are read.
 */
export function servedWakeEvents({ files, held }: { files: string[]; held: ReadonlyMap<string, number>; }): { events: TraceEvent[]; failed: string[]; } {
  const tally: ServedTally = { held, seen: new Set(), events: [], failed: [] };
  for (const file of files) if (existsSync(file)) readServedFile(file, tally);
  return { events: tally.events, failed: tally.failed };
}

type ServedTally = { held: ReadonlyMap<string, number>; seen: Set<string>; events: TraceEvent[]; failed: string[]; };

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

export function line(event: TraceEvent): string {
  const when = isoSeconds(event.at);
  const who = event.session.padEnd(18);
  if (event.source === "github") return `${when}  ${who} ${githubDetail(event)}`;
  if (event.kind === "deferral") return `${when}  ${who} DEFERRED ${event.causeKey}  waited ${clock((event.completedAt ?? event.at) - (event.startedAt ?? event.at))} (from ${isoSeconds(event.startedAt ?? event.at)}Z), ${event.how}`;
  if (event.kind === "turn" && event.tokens) return `${when}  ${who} ${turnDetail(event, event.tokens)}`;
  if (event.kind === "wake") {
    const lag = event.deliveryLagMs === null || event.deliveryLagMs === undefined ? "" : `  lag ${clock(event.deliveryLagMs)}`;
    return `${when}  ${who} WAKE   ${event.causeKey ?? "(no ledger line)"}${lag}`;
  }
  return `${when}  ${who} COMPACTION`;
}

const githubDetail = (event: TraceEvent) => (GITHUB_DETAIL[event.kind] ?? (() => event.kind))(event);

export const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM:SS".length).replace("T", " ");

function turnDetail(event: TraceEvent, tokens: NonNullable<TraceEvent["tokens"]>) {
  const cost = event.costUsd === null || event.costUsd === undefined ? "$?" : `$${event.costUsd.toFixed(COST_DECIMALS)}`;
  const wall = event.wallClockMs === null || event.wallClockMs === undefined ? "?" : clock(event.wallClockMs);
  return `turn   ${wall.padStart(7)}  ${cost.padStart(8)}  ${tokenLine(tokens)}  ${event.model}${event.sidechain ? " (subagent)" : ""}`;
}

const tokenLine = (tokens: Tokens) => `in ${tokens.input} out ${tokens.output} read ${tokens.cacheRead} write ${tokens.cacheWrite5m + tokens.cacheWrite1h}`;

export function clock(ms: number) {
  const seconds = Math.round(ms / MS_PER_SECOND);
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}s`;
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

/**
 * agent-org#1208 (a11ign#928): THE TICK'S TWO HEALTH SIGNALS, tick wall p50/p95 and `tick-overran` wakes per day, read from the SAME cost file and ledger the standing row's table is drawn
 * from (`tickHealthOf`), so the weekly report and `org-health` print one measurement. A slow tick wakes nobody, so that case reads 0; a file that cannot be read is said, never a zero.
 * @param cache the directory the wake ledger and the cost file are in @param {number} now
 */
export function tickHealthFooter(cache: string, now: number): string[] {
  const read = (file: string): string | null => {
    try {
      return readFileSync(join(cache, file), "utf8");
    } catch {
      return null;
    }
  };
  const costText = read(TICK_COST_FILE);
  if (costText === null) return [`TICK HEALTH: not read: ${join(cache, TICK_COST_FILE)} could not be read`];
  return [`TICK HEALTH (last 24 h, the record's own cost file): ${tickHealthLine(tickHealthOf({ costText, ledgerText: read("wake-ledger"), now }))}`];
}
