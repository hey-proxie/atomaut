/**
 * Split out of `src/trace/store.ts` so every part stays within 500 lines (max-lines burndown, module 65 declarations).,Moved: BACKSLASH_BYTE, CLIENT_CACHE_READ_RATE, COMPACT_QUERY_SOURCE, COST_BY, Copies, CostBy, CostRow, Duplicates, GH_CALL_AFTER_ID, HOUR_CHARS, ID_PREFIX, LEDGER_READS, MS_PER_SECOND, NEWLINE_BYTE, NO_KEY, OUTCOME_QUIET_MS, Pass, QUOTE_BYTE, REWRITE_ATTEMPTS, RewriteOptions, RewriteStage, STORE_READ_CHUNK, SUMMARY_MATCH_MS, StoreCount, SummaryRequest, TAIL_POLLS, TAIL_POLL_MS, WINDOW_SLACK_MS, addEvent, appendEvents, appendToStore, bytesFrom, callsWithin, compactStore, countLine, countOf, dropEarlier, eachLine, eachLineOfFile, endsMidLine, eventsForRow, eventsOfDeferrals, flushFull, holdEvent, idOfLine, keepCopies, keepLine, linesOf, measureCompactions, openStore, pricedTurn, pushTo, readStore, rewriteOnce, rewritePass, rewriteStore, rewriteUntilNotReplaced, settledTail, swapIn, takeEndedLines, untoldTurns, withCompactionUsage, writeKept, writeLate, writeTemp. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  appendFileSync, closeSync, constants, copyFileSync, existsSync, fstatSync, fsyncSync,
  mkdirSync, openSync, readSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import type { EndedDeferral } from "../deferral-log.ts";
import { restampStoreBytes } from "./ingest-state.ts";
import { type Tokens } from "./tokens.ts";
import { costOf } from "./prices.ts";
import { subjectOfSession } from "../ticket-mode/outcomes/session-subject.ts";
import { NO_USAGE_RECORD, subjectOf, subjectsOf } from "./store-m1.ts";
import type { TraceEvent } from "./store-m1.ts";

/**
 * One event per ended deferral of the gate's log (`deferral-log.ts`). The id is made of the cause key and the start, so a line read twice (a tick killed between the log and `wake-deferred` appends it
 * again) is the one event. `at` is the END, which is when the store learned of it; the start is `startedAt`.
 */
export function eventsOfDeferrals(spans: EndedDeferral[], rowRepo: string): TraceEvent[] {
  return spans.map(({ key, startMs, endMs, how }) => {
    const [session = key, cause = null] = key.split("/");
    const subject = subjectOf(key);
    const several = subjectsOf(key);
    const isSessionOnly = subject.row === null && subject.pr === null && !several.rows && !several.prs;
    const named = isSessionOnly ? subjectOfSession(session, rowRepo) : { ...subject, ...several };
    return { id: `deferral:${key}:${startMs}`, kind: "deferral", source: "deferral-log", at: endMs, session, ...named, cause, causeKey: key, wakeId: null, startedAt: startMs, completedAt: endMs, how };
  });
}

/** What of an `otel-receiver.ts` `api_request` the join reads (the store holds it under `kind: "api_request"`). */
export type SummaryRequest = { kind?: string; id: string; at: number; sessionId: string | null; querySource?: string | null; model: string | null;
  usage: { input: number | null; output: number | null; cacheRead: number | null; cacheCreation: number | null }; };

/** A request and the summary record it wrote are stamped milliseconds apart (measured: 5 ms); a minute is far more than that and far less than the gap between two compactions. */
export const SUMMARY_MATCH_MS = 60_000;

const COMPACT_QUERY_SOURCE = "compact";

/**
 * The batch an ingest appends, with the usage of each compaction's summary call where the store holds the exporter's request for it: the compactions of the batch, and the ones
 * already stored `unmeasured` whose request has arrived since (the receiver is another writer, so it is often later than the transcript). A late one is a corrected copy of the
 * stored event and replaces it (SUPERSEDED); one still `unmeasured` is not appended again.
 * @param batch the batch an ingest appends, whose compactions may gain their usage from requests the store holds
 * @param stored the store's events, among them the `api_request` lines of `otel-receiver.ts`
 */
export function withCompactionUsage(batch: TraceEvent[], stored: TraceEvent[]): TraceEvent[] {
  const requests = stored.filter((event) => (event.kind as string) === "api_request") as unknown as SummaryRequest[];
  if (requests.length === 0) return batch;
  const inBatch = new Set(batch.map((event) => event.id));
  const late = stored.filter((event) => event.kind === "compaction" && event.unmeasured === NO_USAGE_RECORD && !inBatch.has(event.id));
  const measured = new Map(measureCompactions([...batch.filter((event) => event.kind === "compaction"), ...late], requests).map((event) => [event.id, event]));
  return [...batch.map((event) => measured.get(event.id) ?? event), ...late.map((event) => measured.get(event.id) as TraceEvent).filter((event) => event.unmeasured === undefined)];
}

/**
 * The compactions with the usage of the call that wrote their summary, where Claude Code's exporter saw it: `api_request` with `query_source: "compact"`, of the same session id,
 * nearest the summary record, each request used once. Its tokens go in the store's shape (an unsplit cache write at the 1-hour rate, as the COST definition says), priced by `costOf`:
 * `null` for a model with no price, never 0. A compaction with no such request, or whose request lacks a count, is returned as it came: `unmeasured`, not free.
 * It is a SEPARATE API call from every turn, so no turn changes and none is added.
 */
export function measureCompactions(compactions: TraceEvent[], requests: SummaryRequest[]): TraceEvent[] {
  const wanted = requests.filter((request) => request.kind === "api_request" && request.querySource === COMPACT_QUERY_SOURCE && request.sessionId !== null);
  const used = new Set<string>();
  return [...compactions].sort((a, b) => a.at - b.at).map((compaction) => {
    if (compaction.kind !== "compaction" || compaction.transcript === undefined) return compaction;
    const near = wanted.filter((request) => request.sessionId === compaction.transcript && !used.has(request.id) && Math.abs(request.at - compaction.at) <= SUMMARY_MATCH_MS)
      .sort((a, b) => Math.abs(a.at - compaction.at) - Math.abs(b.at - compaction.at) || a.at - b.at);
    const found = near.find(({ usage }) => [usage.input, usage.output, usage.cacheRead, usage.cacheCreation].every((count) => count !== null));
    if (!found) return compaction;
    used.add(found.id);
    const tokens: Tokens = { input: found.usage.input as number, output: found.usage.output as number, cacheRead: found.usage.cacheRead as number, cacheWrite5m: 0, cacheWrite1h: found.usage.cacheCreation as number };
    const measured: TraceEvent = { ...compaction, tokens, costUsd: found.model === null ? null : costOf(found.model, tokens) };
    if (found.model !== null) measured.model = found.model;
    delete measured.unmeasured;
    return measured;
  });
}

/** Bytes read from the store at a time. The file is never held as ONE string: V8 refuses a string past 2^29-24 characters, and the store crossed that at 537,274,044 bytes. */
export const STORE_READ_CHUNK = 8 * 1024 * 1024;

const NEWLINE_BYTE = 0x0a;

export const GH_CALL_AFTER_ID = Buffer.from(',"kind":"gh_call"');

export const ID_PREFIX = Buffer.from('{"id":"');

export const QUOTE_BYTE = 0x22;

export const BACKSLASH_BYTE = 0x5c;

/** `ids` maps each id found on more than one line to the number of lines it is on; `extra` is the lines past the first of each, which is what `compact-store` removes. */
export type Duplicates = { lines: number; distinct: number; extra: number; ids: Map<string, number>; };

/**
 * The id of one stored line WITHOUT parsing the line into an event: an event is written `{"id":"...",...}`, so the id is the bytes up to the next quote. A line that does not start that
 * way, or whose id holds an escape, is parsed as JSON, so the answer never depends on the key order of the writer that wrote it.
 */
export function idOfLine(line: Buffer): string {
  if (line.subarray(0, ID_PREFIX.length).equals(ID_PREFIX)) {
    const close = line.indexOf(QUOTE_BYTE, ID_PREFIX.length);
    if (close !== -1 && !line.subarray(ID_PREFIX.length, close).includes(BACKSLASH_BYTE)) return line.toString("utf8", ID_PREFIX.length, close);
  }
  const { id } = JSON.parse(line.toString("utf8"));
  if (typeof id !== "string") throw new Error(`a stored line carries no id: ${line.toString("utf8", 0, 120)}`);
  return id;
}

/** What Claude Code's own cost display reads a cache-read token at, per million (the stored value was priced at it until 2026-10-08, and `PRICES` holds the page's rate). */
export const CLIENT_CACHE_READ_RATE = 0.2;

export type CostBy = "day" | "row" | "cause" | "session";

export const COST_BY: CostBy[] = ["day", "row", "cause", "session"];

export type CostRow = { key: string; turns: number; unpriced: number; usd: number; usdAtClientRate: number; };

export const NO_KEY = { row: "(no row)", cause: "(no cause)" };

export function pricedTurn(turn: TraceEvent) {
  const usd = turn.tokens ? costOf(turn.model, turn.tokens) : null;
  const atClient = turn.tokens ? costOf(turn.model, turn.tokens, CLIENT_CACHE_READ_RATE) : null;
  return { turn, usd, atClient };
}

/** What a store file holds: its lines, the ids among them, the lines a rewrite removes (all but the last copy of an id) and how many of those are of each `kind`. */
type StoreCount = { lines: number; distinct: number; removed: number; byKind: Record<string, number>; };

const TAIL_POLLS = 100;

const TAIL_POLL_MS = 10;

/** A rewrite that finds the file replaced under it by another rewrite starts again, this many times, then says so. */
const REWRITE_ATTEMPTS = 3;

/** Where a rewrite is, for a test that must append as the other writer would: after the file is read, after the temp file is written, after the rename. */
export type RewriteStage = "scanned" | "written" | "renamed";

/**
 * `compact-store`: the one-off that leaves ONE line per event id in a store written before `appendToStore` replaced a superseded copy (agent-org#475). It prints the lines, the distinct
 * ids, the lines it would remove and their count by kind; `dryRun` stops there and writes nothing. Otherwise it copies the store to `<store>.bak-<UTC date>` FIRST (refused when that
 * name exists: an earlier backup holds older bytes), rewrites, and prints the same counts read back from the new file. The rewrite restamps the ingest state's `storeBytes`.
 * @returns the lines to print
 */
export function compactStore({ store, dryRun, now = Date.now() }: { store: string; dryRun: boolean; now?: number; }): string[] {
  if (!existsSync(store)) throw new Error(`no store at ${store}`);
  const before = rewriteStore(store, { dryRun: true });
  const out = [countLine("before", before)];
  if (dryRun) return [...out, `dry run: ${before.removed} lines would be removed; nothing was written`];
  if (before.removed === 0) return [...out, "nothing to remove: the store was not rewritten and no backup was made"];
  const backup = `${store}.bak-${new Date(now).toISOString().slice(0, 10)}`;
  copyFileSync(store, backup, constants.COPYFILE_EXCL);
  out.push(`backup: ${backup}`);
  const done = rewriteStore(store);
  out.push(`rewritten: ${done.removed} lines removed`);
  return [...out, countLine("after", rewriteStore(store, { dryRun: true }))];
}

const countLine = (label: string, count: StoreCount) => {
  const kinds = Object.entries(count.byKind).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([kind, lines]) => `${kind} ${lines}`).join(", ");
  return `${label}: ${count.lines} lines, ${count.distinct} distinct ids, ${count.removed} lines ${label === "before" ? "to remove" : "removable"}${kinds ? ` (by kind: ${kinds})` : ""}`;
};

type RewriteOptions = { appended: string; dryRun: boolean; during: (stage: RewriteStage) => void; };

/** The file a pass reads, the temp file it writes, and the rename that puts that in the store's place. */
type Pass = { fd: number; temp: string; putInPlace: () => void; };

/** The last copy of each id a pass has met (`line` is not held on a dry run), and the earlier copies it dropped, counted by kind. */
type Copies = { kept: Map<string, { kind: string; line: Buffer | null; }>; dropped: Map<string, number>; dryRun: boolean; };

/** Open, append, done: for a caller with one batch. */
export const appendEvents = (path: string, events: TraceEvent[]) => appendToStore(openStore(path), events);

/**
 * Add what an open store does not have, as ONE write. An event it already holds is left alone when the new copy is identical (a second call with the same events adds
 * nothing). A copy that DIFFERS supersedes it, and the superseded line does not stay on disk: the file is rewritten (`rewriteStore`) with each id once. A batch of only new ids is
 * a plain append that touches nothing already on disk. A correction is how a fix to the attribution of a turn reaches the turns stored before the fix: ids are stable, so without
 * it they would stay as first read.
 */
export function appendToStore(store: { path: string; events: TraceEvent[]; at: Map<string, number>; unparsed?: Set<string>; }, events: TraceEvent[]): { added: number; superseded: number; skipped: number; } {
  const changes = events.map((event) => ({ event, change: holdEvent(store, event) }));
  const fresh = changes.filter(({ change }) => change !== "skipped").map(({ event }) => event);
  const superseded = changes.filter(({ change }) => change === "superseded").length;
  if (fresh.length > 0) {
    const lines = fresh.map((event) => `${JSON.stringify(event)}\n`).join("");
    if (superseded > 0 && existsSync(store.path)) rewriteStore(store.path, { appended: lines });
    else {
      mkdirSync(dirname(store.path), { recursive: true });
      appendFileSync(store.path, lines);
    }
  }
  return { added: fresh.length - superseded, superseded, skipped: events.length - fresh.length };
}

/**
 * Rewrite the store file so each id is on it ONCE, at the position of its last copy, and return what it held (`dryRun` counts and writes nothing). `appended` is text in the file's own
 * form (lines, each ending in a newline) to be added as if appended: how `appendToStore` lets a superseding copy replace the stored one. The ingest state's `storeBytes` is
 * restamped, because the file is smaller and a smaller store reads as deleted.
 * @param path the store file to rewrite
 * @param options what the rewrite adds as if appended, whether it counts without writing, and the hook each stage calls
 * @param options.appended text in the file's own form (lines, each ending in a newline) to be added as if appended
 * @param options.dryRun whether to count and write nothing
 * @param options.during a parameter so a test can append at each stage, as the receiver would
 */
export function rewriteStore(path: string, { appended = "", dryRun = false, during = () => {} }: { appended?: string; dryRun?: boolean; during?: (stage: RewriteStage) => void; } = {}): StoreCount {
  const count = rewriteUntilNotReplaced(path, { appended, dryRun, during });
  if (!dryRun) restampStoreBytes(path);
  return count;
}

function rewriteUntilNotReplaced(path: string, options: RewriteOptions): StoreCount {
  for (let attempt = 0; attempt < REWRITE_ATTEMPTS; attempt += 1) {
    const count = rewriteOnce(path, options);
    if (count !== null) return count;
  }
  throw new Error(`${path} was replaced by another writer in each of ${REWRITE_ATTEMPTS} attempts to rewrite it: nothing was lost, run it again`);
}

/**
 * ONE PASS OF A REWRITE, or `null` when the file was replaced under it. The file is streamed once (a line is kept as its own bytes, not parsed and written again), each id keeps its
 * LAST copy at the position of that copy (what `readStore` gives it), `appended` is added as if it had been appended, and the result goes to a temp file in the same directory and is renamed
 * over the store.
 *
 * THE OTHER WRITER (`otel-receiver.ts` appends to this file with `appendFileSync` while the host runs) IS NOT LOST BY RE-READING, NOT BY A LOCK: the file is held open, so its old inode
 * stays readable after the rename, and what was appended past the bytes this pass consumed is read from it (a) when the temp file is written, and added to it, and (b) again after the
 * rename, where it is appended to the new file. The receiver is not changed and takes no lock, so a rewrite never stalls a request. What remains is a window of microseconds in (b):
 * an `appendFileSync` that opened the old file before the rename and writes after the sweep found nothing. A line appended by another process that is itself a copy of an id the pass
 * kept is added raw, so the id is on the file twice until the next rewrite, and `readStore` takes the later.
 */
function rewriteOnce(path: string, { appended, dryRun, during }: RewriteOptions): StoreCount | null {
  const fd = openSync(path, "r");
  const temp = `${path}.${process.pid}.tmp`;
  let renamed = false;
  const putInPlace = () => {
    renameSync(temp, path);
    renamed = true;
  };
  try {
    return rewritePass(path, { fd, temp, putInPlace }, { appended, dryRun, during });
  } finally {
    closeSync(fd);
    if (!renamed) rmSync(temp, { force: true });
  }
}

function rewritePass(path: string, pass: Pass, { appended, dryRun, during }: RewriteOptions): StoreCount | null {
  const copies: Copies = { kept: new Map(), dropped: new Map(), dryRun };
  const scanned = keepCopies(pass.fd, copies, { appended, during });
  const count = countOf(copies);
  if (dryRun) return count;
  const consumed = writeTemp(pass, copies.kept, { scanned, during });
  if (statSync(path).ino !== fstatSync(pass.fd).ino) return null; // another rewrite replaced the file: what it wrote is not in this pass
  swapIn(path, pass, { consumed, during });
  return count;
}

function countOf({ kept, dropped }: Copies): StoreCount {
  const removed = [...dropped.values()].reduce((sum, lines) => sum + lines, 0);
  return { lines: kept.size + removed, distinct: kept.size, removed, byKind: Object.fromEntries(dropped) };
}

/** Takes the file at `fd` and then `appended` into `copies`, calling `during` between the two; returns the bytes up to and including the last newline read, past which a writer is still writing its line. */
function keepCopies(fd: number, copies: Copies, { appended, during }: { appended: string; during: (stage: RewriteStage) => void; }): number {
  let consumed = 0;
  eachLine(fd, (line, terminated) => {
    if (!terminated) return;
    consumed += line.length + 1;
    keepLine(copies, line);
  });
  during("scanned");
  for (const line of linesOf(Buffer.from(appended))) keepLine(copies, line);
  return consumed;
}

/** The lines of a buffer of complete lines, each as bytes of its own. */
const linesOf = (bytes: Buffer): Buffer[] => bytes.toString("utf8").split("\n").map((line) => Buffer.from(line));

function keepLine(copies: Copies, line: Buffer) {
  if (line.length === 0) return;
  const event = JSON.parse(line.toString("utf8"));
  const earlier = copies.kept.get(event.id);
  if (earlier) dropEarlier(copies, event.id, earlier.kind);
  copies.kept.set(event.id, { kind: String(event.kind ?? "unknown"), line: copies.dryRun ? null : Buffer.from(line) });
}

/** Drops the copy of `id` that `copies` held, of kind `kind`: deleted before it is set again, as `readStore` does, so the id sits at its last copy. */
function dropEarlier(copies: Copies, id: string, kind: string) {
  copies.kept.delete(id);
  copies.dropped.set(kind, (copies.dropped.get(kind) ?? 0) + 1);
}

/** Writes `kept`, then what was appended past `scanned`, to the temp file of `pass`, calling `during` between the two; returns the bytes of the old file now accounted for. */
function writeTemp(pass: Pass, kept: Copies["kept"], { scanned, during }: { scanned: number; during: (stage: RewriteStage) => void; }): number {
  const out = openSync(pass.temp, "w", fstatSync(pass.fd).mode & 0o777);
  try {
    writeKept(out, kept);
    return scanned + writeLate(out, pass.fd, { from: scanned, during });
  } finally {
    closeSync(out);
  }
}

function writeKept(out: number, kept: Copies["kept"]) {
  const pending: Buffer[] = [];
  let pendingBytes = 0;
  for (const { line } of kept.values()) {
    pending.push(line as Buffer, Buffer.from("\n"));
    pendingBytes = flushFull(out, pending, pendingBytes + (line as Buffer).length + 1);
  }
  writeFileSync(out, Buffer.concat(pending));
}

/** Writes to `out` and empties `pending` once its `bytes` reach a chunk; returns the bytes still pending. */
function flushFull(out: number, pending: Buffer[], bytes: number): number {
  if (bytes < STORE_READ_CHUNK) return bytes;
  writeFileSync(out, Buffer.concat(pending.splice(0)));
  return 0;
}

/** Adds to `out` what was appended to `fd` past `from` while it was being read and the temp file written (`during` is told first): after the kept lines, before the rename. Returns how many bytes that was. */
function writeLate(out: number, fd: number, { from, during }: { from: number; during: (stage: RewriteStage) => void; }): number {
  during("written");
  const late = settledTail(fd, from);
  writeFileSync(out, late);
  fsyncSync(out);
  return late.length;
}

/** Renames the temp file of `pass` over `path` (`during` is told), then appends to it what reached the old file past `consumed` before the rename. */
function swapIn(path: string, pass: Pass, { consumed, during }: { consumed: number; during: (stage: RewriteStage) => void; }) {
  pass.putInPlace();
  during("renamed");
  const after = settledTail(pass.fd, consumed);
  if (after.length > 0) appendFileSync(path, after);
}

/** The bytes of `fd` from `from` to its end NOW, once the last of them is a newline: a writer's line is read whole, never as the half a read caught mid-write. */
function settledTail(fd: number, from: number): Buffer {
  let tail = Buffer.alloc(0);
  for (let poll = 0; poll < TAIL_POLLS; poll += 1) {
    tail = bytesFrom(fd, from);
    if (endsMidLine(tail)) Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, TAIL_POLL_MS);
    else return tail;
  }
  throw new Error(`the store ends in a line with no newline (${tail.length} bytes after byte ${from}) that was not completed in ${TAIL_POLLS * TAIL_POLL_MS} ms`);
}

const endsMidLine = (bytes: Buffer) => bytes.length > 0 && bytes[bytes.length - 1] !== NEWLINE_BYTE;

function bytesFrom(fd: number, from: number) {
  const bytes = Buffer.alloc(fstatSync(fd).size - from);
  return bytes.subarray(0, bytes.length > 0 ? readSync(fd, bytes, 0, bytes.length, from) : 0);
}

/**
 * Puts `event` into the open `store` in memory and says what that did. An id `openStoreLight` read for its id only cannot be compared, so it is never superseded here: the hourly full run does that.
 * A new event is pushed on its own, never `push(...fresh)`: a cold run is tens of thousands of events, past the argument limit.
 */
function holdEvent(store: Parameters<typeof appendToStore>[0], event: TraceEvent): "added" | "superseded" | "skipped" {
  if (store.unparsed?.has(event.id)) return "skipped";
  const held = store.at.get(event.id);
  if (held === undefined) return addEvent(store, event);
  if (JSON.stringify(store.events[held]) === JSON.stringify(event)) return "skipped";
  store.events.splice(held, 1, event);
  return "superseded";
}

function addEvent({ at, events }: { at: Map<string, number>; events: TraceEvent[]; }, event: TraceEvent): "added" {
  at.set(event.id, events.length);
  events.push(event);
  return "added";
}

/**
 * The store, read ONCE: its events and where each id sits. A run that appends in several batches (the transcripts, then GitHub) shares one of these, so the
 * file is parsed once per run, not once per transcript (the shipped `appendEvents` re-parsed all of it on every call, about 20 GB of JSON for 1,247 transcripts).
 * @param path the store file to read
 * @param read a parameter so a test can count the reads
 * @returns `at` is each id's index in `events`
 */
export function openStore(path: string, read: (path: string) => TraceEvent[] = readStore): { path: string; events: TraceEvent[]; at: Map<string, number>; } {
  const events = read(path);
  return { path, events, at: new Map(events.map((event, position) => [event.id, position])) };
}

/**
 * The events in a store file: the LAST copy of an id is the event, at the position of its last copy. The file holds one line per id (`appendToStore` replaces a superseded
 * copy), but a file written before that, or by a writer that only appends (`otel-receiver.ts`), can carry an id twice, and this is what reads it right.
 * A line that does not parse THROWS, as it did when the file was one string: a store with a damaged line is reported, never read around.
 * @param path the store file whose events to read
 * @param chunkBytes a parameter so a test can make a line span chunks
 */
export function readStore(path: string, chunkBytes: number = STORE_READ_CHUNK): TraceEvent[] {
  if (!existsSync(path)) return [];
  const last = new Map<string, TraceEvent>();
  eachLineOfFile(path, (line) => {
    if (line.length === 0) return;
    const event = JSON.parse(line.toString("utf8"));
    last.delete(event.id); // delete then set: a map keeps the position of the FIRST set, and the event sits at its last copy
    last.set(event.id, event);
  }, chunkBytes);
  return [...last.values()];
}

export function eachLineOfFile(path: string, take: (line: Buffer, terminated: boolean) => void, chunkBytes: number): void {
  const fd = openSync(path, "r");
  try {
    eachLine(fd, take, chunkBytes);
  } finally {
    closeSync(fd);
  }
}

/**
 * Every line of the file open at `fd`, in order, with whether a newline ended it (only the last can lack one). READ IN CHUNKS AND SPLIT ON THE NEWLINE BYTE
 * (0x0a never occurs inside a multi-byte UTF-8 sequence), so a line is decoded whole and the file's size is no limit. `line` is a view of the chunk: copy it to keep it.
 * @param fd the file descriptor of the file whose lines to read
 * @param take called for each line, with a view of it and whether a newline ended it
 * @param chunkBytes a parameter so a test can make a line span chunks
 */
function eachLine(fd: number, take: (line: Buffer, terminated: boolean) => void, chunkBytes: number = STORE_READ_CHUNK): void {
  const chunk = Buffer.allocUnsafe(chunkBytes);
  let carry: Buffer = Buffer.alloc(0);
  for (let read = readSync(fd, chunk, 0, chunkBytes, null); read > 0; read = readSync(fd, chunk, 0, chunkBytes, null)) carry = takeEndedLines(chunk.subarray(0, read), carry, take);
  take(carry, false);
}

/** Gives `take` each line of `bytes` that a newline ends, the first with `carried` before it, and returns a copy of what no newline ended yet. */
function takeEndedLines(bytes: Buffer, carried: Buffer, take: (line: Buffer, terminated: boolean) => void): Buffer {
  let start = 0;
  for (let end = bytes.indexOf(NEWLINE_BYTE); end !== -1; end = bytes.indexOf(NEWLINE_BYTE, start)) {
    take(start === 0 && carried.length > 0 ? Buffer.concat([carried, bytes.subarray(0, end)]) : bytes.subarray(start, end), true);
    start = end + 1;
  }
  return Buffer.concat(start === 0 ? [carried, bytes] : [bytes.subarray(start)]);
}

/**
 * The events about a subject: those of its rows, and of its pull requests (the ones that close the rows, and the one asked about when it IS a pull request).
 */
export function eventsForRow(events: TraceEvent[], { rows, prs }: { rows: number[]; prs: number[]; }): TraceEvent[] {
  const wantedRows = new Set(rows);
  const wantedPulls = new Set(prs);
  const about = (event: TraceEvent) => (event.row !== null && wantedRows.has(event.row)) || (event.pr !== null && event.repo === null && wantedPulls.has(event.pr))
    || [...(event.rows ?? []), ...(event.touchedRows ?? [])].some((row) => wantedRows.has(row)) || [...(event.prs ?? []), ...(event.touchedPrs ?? [])].some((pr) => wantedPulls.has(pr));
  return events.filter(about)
    .sort((a, b) => a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0) || a.id.localeCompare(b.id));
}

// WHAT A WAKE DID (agent-org#487, Move 0 of a11ign/a11ign#4505): `outcome` and `runId` on a wake event. INFERRED, and `null` wherever the store cannot tell, never `no-op`.
//
// THE WINDOW is the wake's own span: from the second of the order to its last turn (the turns the store gives it by `wakeId`), a little over for a stamp rounded to the second. Not the gap to the
// next order: a seat is idle most of that gap, and an unattributed send from a person's shell would fall in it.
//
// THREE SOURCES, each named by what it can and cannot see. (1) The `gh` ledger's lines (`gh_call` events, keyed by the session id the wrapper writes, `plugins/github/wrapper/gh`): it keeps `argv[1] argv[2]` and
// the exit status, so `issue comment` is a write and `api graphql` is unknowable. (2) The turn's own command text (`touchedRows`, `touchedPrs`) and tool calls (`repoWrite`): a file edit or a
// `git push` is in no ledger. (3) The two `prompt:session` logs (a delivery to an idle seat, a delivery queued for a busy one): `prompt:session` is no `gh` call. ~20% of their senders are
// unknown (no herdr workspace), which can neither be `escalated` nor ruled out, so a window such an unnamed send falls in is `null`.
//
// A GAP IN THE LEDGER READS AS A QUIET SESSION, and it is the way this goes wrong. The ledger keeps 2 MiB and `.hourly` counts what a trim dropped; a trim that outran the ingest leaves the
// store short (measured: 10-09T19 to 10-10T06 held 0 to 22% of the calls the rollup counted, by hour). Two screens, neither proof of a whole ledger: `countedHours` (an hour the count shows the store short of, or has no
// count for) and the turn's own `gh` commands set against the ledger (a window whose text issued `gh` and whose ledger holds no call of the session). Measured against the transcripts'
// command text on 2026-10-10: the first alone let 4 of 130 told `no-op`s through, every one of them a window of the second kind. A window outside the screens can show a write and can never
// show its absence beyond them.
export const MS_PER_SECOND = 1000;

export const HOUR_CHARS = "2026-10-08T13".length;

/** A message is stamped when it ENDS and a ledger line to the second, so a call of the last turn can sit a moment past it. */
export const WINDOW_SLACK_MS = 2 * MS_PER_SECOND;

/** A window no later order has closed is final this long after its last turn. */
export const OUTCOME_QUIET_MS = 15 * 60_000;

/** Calls known to change nothing. `api ...` is NOT here: `gh api <path> -f x=y` is a write and the ledger keeps two words. `auth git-credential` is what `git fetch` and `git push` ask; the push is `repoWrite`'s. */
export const LEDGER_READS = new Set(["issue view", "issue list", "issue status", "pr view", "pr list", "pr status", "pr checks", "pr diff", "run view", "run list", "run watch", "repo view",
  "search issues", "search prs", "label list", "release list", "release view", "auth status", "auth git-credential"]);

export const pushTo = (map: Map<string, TraceEvent[]>, key: string, event: TraceEvent) => {
  const held = map.get(key);
  if (held) held.push(event);
  else map.set(key, [event]);
};

/** The turns of `wake` in time order, or `null` when its outcome is told or `turnsOfWake` holds none for it. */
export function untoldTurns(wake: TraceEvent, turnsOfWake: Map<string, TraceEvent[]>): TraceEvent[] | null {
  const turns = turnsOfWake.get(wake.id);
  if (typeof wake.outcome === "string" || !turns?.length) return null;
  return turns.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export function callsWithin(turns: TraceEvent[], callsOf: Map<string, TraceEvent[]>, { from, to }: { from: number; to: number; }): TraceEvent[] {
  const transcripts = [...new Set(turns.map((turn) => turn.transcript))];
  return transcripts.flatMap((id) => (id ? callsOf.get(id) ?? [] : [])).filter((call) => call.at >= from && call.at <= to);
}
