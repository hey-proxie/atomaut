/**
 * Writes the store file: compacts it, rewrites it while another writer appends to it, and appends events, replacing a superseded copy.
 */
import { appendFileSync, closeSync, constants, copyFileSync, existsSync, fstatSync, fsyncSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { restampStoreBytes } from "../ingest-state.ts";
import type { TraceEvent } from "./event-types.ts";
import { eachLine, NEWLINE_BYTE, openStore, STORE_READ_CHUNK } from "./store-reading.ts";
import { openTraceIndex, type TraceIndex, type Upserted, withStoreLock } from "./trace-index.ts";

/** What a store file holds: its lines, the ids among them, the lines a rewrite removes (all but the last copy of an id), how many of those are of each `kind`, and the empty lines a correction left. */
type StoreCount = { lines: number; distinct: number; removed: number; byKind: Record<string, number>; blank: number; };

const TAIL_POLLS = 100;
const TAIL_POLL_MS = 10;
/** A rewrite that finds the file replaced under it by another rewrite starts again, this many times, then says so. */
const REWRITE_ATTEMPTS = 3;

/** Where a rewrite is, for a test that must append as the other writer would: after the file is read, after the temp file is written, after the rename. */
export type RewriteStage = "scanned" | "written" | "renamed";

/**
 * The lines of a buffer of complete lines, each as bytes of its own.
 * @param bytes the buffer of complete lines
 */
const linesOf = (bytes: Buffer): Buffer[] => bytes.toString("utf8").split("\n").map((line) => Buffer.from(line));

const countLine = (label: string, count: StoreCount) => {
  const kinds = Object.entries(count.byKind).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([kind, lines]) => `${kind} ${lines}`).join(", ");
  return `${label}: ${count.lines} lines, ${count.distinct} distinct ids, ${count.removed} lines ${label === "before" ? "to remove" : "removable"}${kinds ? ` (by kind: ${kinds})` : ""}`;
};

/**
 * `compact-store`: the one-off that leaves ONE line per event id in a store written before `appendToStore` replaced a superseded copy (agent-org#475). It prints the lines, the distinct
 * ids, the lines it would remove and their count by kind; `dryRun` stops there and writes nothing. Otherwise it copies the store to `<store>.bak-<UTC date>` FIRST (refused when that
 * name exists: an earlier backup holds older bytes), rewrites, and prints the same counts read back from the new file. The rewrite restamps the ingest state's `storeBytes`.
 * @param args the store to compact and how
 * @param args.store the store's file
 * @param args.dryRun whether to stop after counting, writing nothing
 * @param args.now the time the backup's date is taken from, in milliseconds since the epoch
 * @returns the lines to print
 */
export function compactStore({ store, dryRun, now = Date.now() }: { store: string; dryRun: boolean; now?: number; }): string[] {
  if (!existsSync(store)) throw new Error(`no store at ${store}`);
  const before = rewriteStore(store, { dryRun: true });
  const out = [countLine("before", before)];
  if (before.blank > 0) out.push(`blank: ${before.blank} bytes left by corrections, which a rewrite reclaims`);
  if (dryRun) return [...out, `dry run: ${before.removed} lines would be removed; nothing was written`];
  if (before.removed === 0 && before.blank === 0) return [...out, "nothing to remove: the store was not rewritten and no backup was made"];
  out.push(`backup: ${backUpStore(store, now)}`);
  const done = withStoreLock(store, () => rewriteStore(store));
  out.push(`rewritten: ${done.removed} lines removed`);
  return [...out, countLine("after", rewriteStore(store, { dryRun: true }))];
}

function backUpStore(store: string, now: number): string {
  const backup = `${store}.bak-${new Date(now).toISOString().slice(0, 10)}`;
  copyFileSync(store, backup, constants.COPYFILE_EXCL);
  return backup;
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

type RewriteOptions = { appended: string; dryRun: boolean; during: (stage: RewriteStage) => void; };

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
 * @param path the store file to rewrite
 * @param options what the pass adds as if appended, whether it counts without writing, and the hook each stage calls
 * @param options.appended text in the file's own form to be added as if appended
 * @param options.dryRun whether to count and write nothing
 * @param options.during the hook each stage calls, so a test can append at each stage
 * @returns what the store held, or `null` when the file was replaced under the pass
 */
function rewriteOnce(path: string, options: RewriteOptions): StoreCount | null {
  const fd = openSync(path, "r");
  const temp = `${path}.${process.pid}.tmp`;
  const swap = renamingOver(temp, path);
  try {
    return rewritePass(path, { fd, temp, putInPlace: swap.putInPlace }, options);
  } finally {
    closeSync(fd);
    if (!swap.renamed()) rmSync(temp, { force: true });
  }
}

function renamingOver(temp: string, path: string): { putInPlace: () => void; renamed: () => boolean; } {
  let renamed = false;
  return {
    putInPlace: () => {
      renameSync(temp, path);
      renamed = true;
    },
    renamed: () => renamed,
  };
}

/** The file a pass reads, the temp file it writes, and the rename that puts that in the store's place. */
type Pass = { fd: number; temp: string; putInPlace: () => void; };

/** The last copy of each id a pass has met (`line` is not held on a dry run), and the earlier copies it dropped, counted by kind. */
type Copies = { kept: Map<string, { kind: string; line: Buffer | null; }>; dropped: Map<string, number>; dryRun: boolean; blank: Map<"bytes", number>; };

/**
 * A pass returns `null` when another rewrite replaced the file under it, since what that rewrite wrote is not in this pass.
 * @param path the store file being rewritten
 * @param pass the file the pass reads and the temp file it writes
 * @param options what the pass adds as if appended, whether it counts without writing, and the hook each stage calls
 * @param options.appended text in the file's own form to be added as if appended
 * @param options.dryRun whether to count and write nothing
 * @param options.during the hook each stage calls, so a test can append at each stage
 * @returns what the store held, or `null` when the file was replaced under the pass
 */
function rewritePass(path: string, pass: Pass, { appended, dryRun, during }: RewriteOptions): StoreCount | null {
  const copies: Copies = { kept: new Map(), dropped: new Map(), dryRun, blank: new Map() };
  const scanned = keepCopies(pass.fd, copies, { appended, during });
  const count = countOf(copies);
  if (dryRun) return count;
  const consumed = writeTemp(pass, copies.kept, { scanned, during });
  if (statSync(path).ino !== fstatSync(pass.fd).ino) return null;
  swapIn(path, pass, { consumed, during });
  return count;
}

function countOf({ kept, dropped, blank }: Copies): StoreCount {
  const removed = [...dropped.values()].reduce((sum, lines) => sum + lines, 0);
  return { lines: kept.size + removed, distinct: kept.size, removed, byKind: Object.fromEntries(dropped), blank: blank.get("bytes") ?? 0 };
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
  for (const line of linesOf(Buffer.from(appended))) if (line.length > 0) keepLine(copies, line);
  return consumed;
}

function keepLine(copies: Copies, line: Buffer) {
  if (line.length === 0) return void copies.blank.set("bytes", (copies.blank.get("bytes") ?? 0) + 1);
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
 * Open, append, done: for a caller with one batch.
 * @param path the store file to append to
 * @param events the events to add
 */
export const appendEvents = (path: string, events: TraceEvent[]) => appendToStore(openStore(path), events);

/**
 * Add what an open store does not have, as ONE write. An event it already holds is left alone when the new copy is identical (a second call with the same events adds
 * nothing). A copy that DIFFERS supersedes it, and the superseded line does not stay on disk: the file is rewritten (`rewriteStore`) with each id once. A batch of only new ids is
 * a plain append that touches nothing already on disk. A correction is how a fix to the attribution of a turn reaches the turns stored before the fix: ids are stable, so without
 * it they would stay as first read.
 * @param store the open store, as `openStore` gives it
 * @param store.path the store's file
 * @param store.events the events the store holds
 * @param store.at the position of each id in the events
 * @param events the events to add or correct
 * @returns how many were added, how many superseded a stored copy, and how many were skipped as identical
 */
export function appendToStore(store: OpenStore, events: TraceEvent[]): { added: number; superseded: number; skipped: number; } {
  const changes = events.map((event) => ({ event, change: holdEvent(store, event) }));
  const fresh = changes.filter(({ change }) => change !== "skipped").map(({ event }) => event);
  const superseded = changes.filter(({ change }) => change === "superseded").length;
  if (fresh.length > 0) writeFreshEvents(store.path, fresh, superseded);
  return { added: fresh.length - superseded, superseded, skipped: events.length - fresh.length };
}

/**
 * {@link appendToStore} for a run beside the ingest: the file is written through its index (`trace-index.ts`), which appends a correction and blanks the old line instead of rewriting the store, and the
 * events read are kept in step.
 * @param store the open store, as `openStore` gives it
 * @param events the events to add or correct
 * @returns what the file gained and had corrected
 */
export function appendThroughIndex(store: OpenStore, events: TraceEvent[]): Upserted {
  const index = openTraceIndex(store.path);
  try {
    return writeAndHold(index, store, events);
  } finally {
    index.close();
  }
}

/** Writes `events` through `index`, and holds them in the open `store` as well. */
function writeAndHold(index: TraceIndex, store: OpenStore, events: TraceEvent[]): Upserted {
  const written = index.upsert(events);
  for (const event of events) holdEvent(store, event);
  return written;
}

type OpenStore = { path: string; events: TraceEvent[]; at: Map<string, number>; };

function writeFreshEvents(path: string, fresh: TraceEvent[], superseded: number): void {
  const lines = fresh.map((event) => `${JSON.stringify(event)}\n`).join("");
  if (superseded > 0 && existsSync(path)) rewriteStore(path, { appended: lines });
  else {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, lines);
  }
}

/**
 * Puts `event` into the open `store` in memory and says what that did.
 * A new event is pushed on its own, never `push(...fresh)`: a cold run is tens of thousands of events, past the argument limit.
 */
function holdEvent(store: OpenStore, event: TraceEvent): "added" | "superseded" | "skipped" {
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
