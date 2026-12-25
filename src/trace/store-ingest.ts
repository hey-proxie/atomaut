/**
 * How one run reads the new lines of the transcripts and the deferral logs into the store, each file from the byte its ingest state says.
 */
import { HEAD_BYTES, fingerprint, planRead } from "./ingest-state.ts";
import type { Carry, FileState, IngestState } from "./ingest-state.types.ts";
import { type Dirent, type Stats, closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import type { GhCallsReport } from "./gh-calls.types.ts";
import type { LedgerEntry } from "../readings/wakes-per-row.ts";
import { type TraceEvent, type TraceIndex, eventsOfDeferrals, eventsOfTranscript, withCompactionUsage } from "./store.ts";
import { compactionEvidence } from "./store/index-queries.ts";
import { eventsOfCodexSession } from "./codex-turns.ts";
import { join } from "node:path";
import { parseDeferralLog } from "../queue/deferral-log.ts";
import { attempt } from "../lib/attempt.ts";
import type { OutcomesReport } from "./wake-outcome-settling.ts";

const NEWLINE = 0x0a;

const CODEX_DEPTH = 3;

export type IngestReport = { read: number; codexRead: number; unchanged: number; bytesRead: number; unreadableLines: number; failed: string[]; reread: string[]; heldBack: number; added: number;
  coldStart: string | null; firstRunAt: number; firstRunSince: number; indexRebuilt?: string; ghCalls?: GhCallsReport; deferrals?: DeferralsReport; outcomes?: OutcomesReport; };

/** The two kinds of session file, and how each is read: a Codex session has no wake, no ledger line and no message held back. */
const READERS = {
  claude: ({ text, file, ledger, rowRepo, carry, now }: Parameters<typeof eventsOfTranscript>[0]) => eventsOfTranscript({ text, file, ledger, rowRepo, carry, now }),
  codex: ({ text, file, rowRepo, carry }: Parameters<typeof eventsOfCodexSession>[0]) => ({ ...eventsOfCodexSession({ text, file, rowRepo, carry }), held: 0, settleAt: null, namedLate: false }),
};

export type DeferralsReport = { read: number; unchanged: number; absent: string[]; failed: string[]; spans: number; reread: string[]; added: number; };

/**
 * Ingest the gate's deferral logs (`deferral-log.ts`) INCREMENTALLY, through the same state as the transcripts (#3526): only the bytes a log gained are read, and a log that shrank or whose first
 * bytes changed is read again from byte 0 and SAID. One event per span, written to the store as ONE batch; the state is the caller's to save AFTER that append. A log that does not exist
 * (a host whose gate has not ticked since #3510) is listed as absent, never as empty.
 * @param deferrals the logs, the store and the state they are ingested through
 * @param deferrals.logs the deferral log files
 * @param deferrals.rowRepo the repository of the rows, as owner/name
 * @param deferrals.index the store's index
 * @param deferrals.state the ingest state
 * @param deferrals.now the time of the run
 */
export function ingestDeferrals({ logs, rowRepo, index, state, now }: { logs: string[]; rowRepo: string; index: TraceIndex; state: IngestState; now: number; }): { report: DeferralsReport; state: IngestState; } {
  const files = { ...state.files };
  const report: DeferralsReport = { read: 0, unchanged: 0, absent: [], failed: [], spans: 0, reread: [], added: 0 };
  const batch: TraceEvent[] = [];
  for (const file of logs) {
    const done = existsSync(file) ? ingestDeferralFile(file, { state, now, rowRepo, batch, report }) : markAbsentLog(file, report);
    if (done) files[file] = done.next ?? files[file];
  }
  report.added = index.upsert(batch).added;
  return { report, state: { ...state, files } };
}

/**
 * A deferral log that does not exist: listed as absent, and nothing is read from it.
 * @param file the deferral log
 * @param report the report of the run
 */
function markAbsentLog(file: string, report: DeferralsReport): null {
  report.absent.push(file);
  return null;
}

/**
 * One deferral log of an ingest: `null` when it could not be read (listed as failed), else the state it reached.
 * @param file the deferral log
 * @param ingest the state, the time, the repository of the rows, and the batch and report of the run
 * @param ingest.state the ingest state read before
 * @param ingest.now the time of the run
 * @param ingest.rowRepo the repository of the rows, as owner/name
 * @param ingest.batch the events the run appends
 * @param ingest.report the report of the run
 */
function ingestDeferralFile(file: string, { state, now, rowRepo, batch, report }: { state: IngestState; now: number; rowRepo: string; batch: TraceEvent[]; report: DeferralsReport; }): { next: FileState | null; } | null {
  try {
    return { next: ingestDeferralLog({ file, entry: state.files[file], now }, { rowRepo, batch, report }) };
  } catch (cause) {
    report.failed.push(`${file}: ${(cause as Error).message}`);
    return null;
  }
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
 * @param asked the log, its state entry and the time
 * @param asked.file the deferral log
 * @param asked.entry what the state holds for the file, or undefined
 * @param asked.now the time of the run
 */
function readDeferralLog({ file, entry, now }: { file: string; entry: FileState | undefined; now: number; }) {
  const stat = statSync(file);
  const bytes = readFileSync(file);
  const plan = planRead({ entry, stat: { size: bytes.length, mtimeMs: stat.mtimeMs }, now, headMatches: () => !entry || fingerprint(bytes.subarray(0, entry.headBytes)) === entry.headHash });
  if (plan.action === "skip") return null;
  const start = plan.action === "resume" && entry ? entry.offset : 0;
  const text = bytes.subarray(start, bytes.lastIndexOf(NEWLINE) + 1).toString("utf8");
  const consumed = Buffer.byteLength(text);
  return { spans: parseDeferralLog(text, file), next: deferralStateAfter({ entry, stat, bytes, start, consumed, now }), reread: plan.reason };
}

/**
 * The state a deferral log is left in once its whole lines from `start` are read.
 * @param reading the state the read began from, the file's stat, its bytes, where the read began, and what it consumed
 * @param reading.entry what the state held for the file, or undefined
 * @param reading.stat the file's size and modification time
 * @param reading.stat.mtimeMs its modification time in milliseconds
 * @param reading.bytes the file's bytes
 * @param reading.start the byte the read began at
 * @param reading.consumed the bytes read
 * @param reading.now the time of the run
 */
function deferralStateAfter({ entry, stat, bytes, start, consumed, now }: { entry: FileState | undefined; stat: { mtimeMs: number; }; bytes: Buffer; start: number; consumed: number; now: number; }): FileState {
  const head = start === 0 ? bytes.subarray(0, Math.min(HEAD_BYTES, consumed)) : null;
  return {
    offset: start + consumed, size: bytes.length, mtimeMs: stat.mtimeMs, firstReadAt: entry?.firstReadAt ?? now, settleAt: null, carry: { session: null, owner: null, lastAt: null, used: [] },
    headBytes: head ? head.length : (entry?.headBytes ?? 0), headHash: head ? fingerprint(head) : (entry?.headHash ?? fingerprint(Buffer.alloc(0))),
  };
}

/**
 * Ingest the transcripts modified since `since` that gained bytes since the state last saw them. Their events are written to the store as ONE batch, and the
 * state returned is to be saved AFTER that append: a run killed in between leaves a state older than the store, which costs a re-read and no more. A file that cannot
 * be read is listed, never skipped quietly.
 * @param run the roots, ledger and store of one ingest
 * @param run.root the transcripts' root directory
 * @param run.codexRoot the Codex sessions' root directory, or null
 * @param run.since the earliest modification time read
 * @param run.ledger the entries of the wake ledger
 * @param run.rowRepo the repository of the rows, as owner/name
 * @param run.index the store's index
 * @param run.state the ingest state read before
 * @param run.coldStart why the state was rebuilt, or null
 * @param run.now the time of the run
 */
export function ingest({ root, codexRoot = null, since, ledger, rowRepo, index, state, coldStart = null, now = Date.now() }: {
        root: string; codexRoot?: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; index: TraceIndex;
        state: IngestState; coldStart?: string | null; now?: number;
    }): IngestReport & { state: IngestState; } {
  const meter = new ByteMeter();
  const batch: TraceEvent[] = [];
  const reread: string[] = [];
  const counts = { read: 0, unchanged: 0, unreadableLines: 0, heldBack: 0, codexRead: 0 };
  const pass = readEachTranscript({ sources: transcriptSourcesOf({ root, codexRoot, since }), state, ledger, rowRepo, now, meter, batch, reread, counts });
  const added = writeTurns(index, batch);
  return { ...counts, bytesRead: meter.bytes, failed: pass.failed, reread, added, coldStart, firstRunAt: state.firstRunAt, firstRunSince: state.firstRunSince, state: { ...state, files: pass.files } };
}

/** Writes the `batch` of the transcripts to the store of `index`, each compaction with the usage the store holds for it; returns how many events were new. */
function writeTurns(index: TraceIndex, batch: TraceEvent[]): number {
  const transcripts = batch.flatMap((event) => (event.kind === "compaction" && event.transcript ? [event.transcript] : []));
  return index.upsert(withCompactionUsage(batch, compactionEvidence(index, transcripts))).added;
}

/**
 * The transcripts of each kind that the ingest looks at, in the order they are read: the Claude Code sessions, then the Codex ones when there is a Codex root.
 * @param roots the roots of the transcripts, and the earliest modification time read
 * @param roots.root the transcripts' root directory
 * @param roots.codexRoot the Codex sessions' root directory, or null
 * @param roots.since the earliest modification time read
 */
function transcriptSourcesOf({ root, codexRoot, since }: { root: string; codexRoot: string | null; since: number; }) {
  const sources = [{ kind: "claude" as const, files: transcriptsSince(root, since, 1) },
    ...(codexRoot && existsSync(codexRoot) ? [{ kind: "codex" as const, files: transcriptsSince(codexRoot, since, CODEX_DEPTH) }] : [])];
  return sources.flatMap((source) => source.files.map((found) => ({ kind: source.kind, ...found })));
}

/**
 * Reads each transcript of the sources: the state it reached is kept, and one that cannot be read is listed as failed and keeps its state.
 * @param reading the sources, the state, the wake ledger and the run's accumulators
 * @param reading.sources the transcripts to read
 * @param reading.state the ingest state read before
 * @param reading.ledger the entries of the wake ledger
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.now the time of the run
 * @param reading.meter the counter that the bytes read are added to
 * @param reading.batch the events the run appends
 * @param reading.reread the reasons transcripts were read again
 * @param reading.counts the counts of the run
 */
function readEachTranscript({ sources, state, ledger, rowRepo, now, meter, batch, reread, counts }: {
  sources: ReturnType<typeof transcriptSourcesOf>; state: IngestState; ledger: LedgerEntry[]; rowRepo: string; now: number; meter: ByteMeter; batch: TraceEvent[]; reread: string[]; counts: TranscriptCounts;
}) {
  const files = { ...state.files };
  const failed: string[] = [];
  for (const found of sources) {
    const outcome = attempt(() => ingestTranscript({ file: found.file, kind: found.kind, stat: found.stat, entry: state.files[found.file], ledger, rowRepo, now }, { meter, batch, reread, counts }));
    if (outcome.ok) files[found.file] = outcome.value ?? files[found.file];
    else failed.push(`${found.file}: ${(outcome.error as Error).message}`);
  }
  return { files, failed };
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

/**
 * A file that vanished between the listing and the stat is not a transcript to read; any other failure is real and throws.
 * @param path the file to stat
 */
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
 * A transcript the state cannot be trusted for is read again from byte 0, and the session its order names after some of its turns is read from byte 0 too.
 * @param asked the transcript, the state it is read from, and the wake ledger
 * @param asked.file the transcript's path
 * @param asked.kind whether it is a Claude Code or a Codex session
 * @param asked.stat its size and modification time
 * @param asked.stat.size the size in bytes
 * @param asked.stat.mtimeMs the modification time in milliseconds
 * @param asked.entry what the state holds for it, or undefined
 * @param asked.ledger the entries of the wake ledger
 * @param asked.rowRepo the repository of the rows, as owner/name
 * @param asked.now the time of the run
 * @param meter the counter that the bytes read are added to
 */
function readTranscript({ file, kind, stat, entry, ledger, rowRepo, now }: {
        file: string; kind: keyof typeof READERS; stat: { size: number; mtimeMs: number; }; entry: FileState | undefined; ledger: LedgerEntry[];
        rowRepo: string; now: number;
    }, meter: ByteMeter) {
  const headMatches = () => !entry || fingerprint(readRange({ file, start: 0, end: entry.headBytes, meter })) === entry.headHash;
  const plan = planRead({ entry, stat, now, headMatches });
  if (plan.action === "skip") return null;
  const readFrom = (start: number, carry: Carry | null) => readTranscriptFrom({ file, kind, size: stat.size, start, carry, ledger, rowRepo, now, meter });
  const { pass, reread } = readPassOf({ plan, entry, readFrom });
  const { bytes, start, result } = pass;
  return { result, reread: reread ? `${file}: ${reread}` : null, next: stateAfterTranscript({ entry, stat, now, result, bytes, start }) };
}

type TranscriptPass = { bytes: Buffer; start: number; result: ReturnType<typeof eventsOfTranscript>; };

/**
 * The pass that reads a transcript: from the state's offset, or from byte 0 again when its session was named by an order after turns it had already read.
 * @param reading the plan, the state it was made from, and the reader of a pass
 * @param reading.plan what the plan says to read
 * @param reading.entry what the state holds for the transcript, or undefined
 * @param reading.readFrom the reader of a pass from a byte, with its carry
 */
function readPassOf({ plan, entry, readFrom }: { plan: ReturnType<typeof planRead>; entry: FileState | undefined; readFrom: (start: number, carry: Carry | null) => TranscriptPass; }): { pass: TranscriptPass; reread: string | null; } {
  const first = plan.action === "resume" && entry ? readFrom(entry.offset, entry.carry) : readFrom(0, null);
  if (!first.result.namedLate) return { pass: first, reread: plan.reason };
  return { pass: readFrom(0, null), reread: "its session was named by an order after turns it had already read" };
}

/**
 * Reads the bytes of a transcript from `start` to its size, and parses them.
 * @param reading the transcript, where to start, its carry, and the reader
 * @param reading.file the transcript's path
 * @param reading.kind whether it is a Claude Code or a Codex session
 * @param reading.size its size in bytes
 * @param reading.start the byte to start from
 * @param reading.carry what the state carries into the read, or null
 * @param reading.ledger the entries of the wake ledger
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.now the time of the run
 * @param reading.meter the counter that the bytes read are added to
 */
function readTranscriptFrom({ file, kind, size, start, carry, ledger, rowRepo, now, meter }: { file: string; kind: keyof typeof READERS; size: number; start: number; carry: Carry | null; ledger: LedgerEntry[]; rowRepo: string; now: number; meter: ByteMeter; }): TranscriptPass {
  const bytes = readRange({ file, start, end: size, meter });
  return { bytes, start, result: (READERS[kind] as (input: Parameters<typeof eventsOfTranscript>[0]) => ReturnType<typeof eventsOfTranscript>)({ text: bytes.toString("utf8"), file, ledger, rowRepo, carry, now }) };
}

/**
 * The state a transcript is left in once a pass has read it.
 * @param left the state the pass began from, the file's stat, and the pass
 * @param left.entry what the state held for the transcript, or undefined
 * @param left.stat the transcript's size and modification time
 * @param left.stat.size its size in bytes
 * @param left.stat.mtimeMs its modification time in milliseconds
 * @param left.now the time of the run
 * @param left.result what the pass parsed
 * @param left.bytes the bytes the pass read
 * @param left.start the byte the pass started at
 */
function stateAfterTranscript({ entry, stat, now, result, bytes, start }: { entry: FileState | undefined; stat: { size: number; mtimeMs: number; }; now: number; result: TranscriptPass["result"]; bytes: Buffer; start: number; }): FileState {
  const head = start === 0 ? bytes.subarray(0, Math.min(HEAD_BYTES, result.consumed)) : null;
  return {
    offset: start + result.consumed, size: stat.size, mtimeMs: stat.mtimeMs, firstReadAt: entry?.firstReadAt ?? now, settleAt: result.settleAt, carry: result.carry,
    headBytes: head ? head.length : (entry?.headBytes ?? 0), headHash: head ? fingerprint(head) : (entry?.headHash ?? fingerprint(Buffer.alloc(0))),
  } as FileState;
}

/**
 * Read `[start, end)` of a file, counting what was read: the report says how many bytes a run touched, so "only what changed" is a measurement.
 * @param reading the file, the range, and the counter
 * @param reading.file the file to read
 * @param reading.start the first byte to read
 * @param reading.end the byte after the last one to read
 * @param reading.meter the counter that the bytes read are added to
 */
function readRange({ file, start, end, meter }: { file: string; start: number; end: number; meter: ByteMeter; }) {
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
export class ByteMeter {
  #bytes = 0;

  add(bytes: number): void {
    this.#bytes += bytes;
  }

  get bytes(): number {
    return this.#bytes;
  }
}
