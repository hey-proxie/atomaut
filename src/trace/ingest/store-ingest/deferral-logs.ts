/**
 * How one run reads the new lines of the gate's deferral logs into the store.
 */

import { existsSync, readFileSync,statSync } from "node:fs";

import { parseDeferralLog } from "../../../queue/deferral-log.ts";
import type { TraceEvent } from "../../store.ts";
import { eventsOfDeferrals } from "../../store/subjects/deferral-events.ts";
import { fingerprint, HEAD_BYTES,planRead } from "../ingest-state.ts";
import type { FileState } from "../ingest-state.types.ts";
import type { DeferralFileResult, DeferralFileRun, DeferralLogRead, DeferralSink, DeferralsOutcome, DeferralsReport, DeferralsRun, DeferralStateReading } from "./deferral-logs.types.ts";

const NEWLINE = 0x0a;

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
export function ingestDeferrals({ logs, rowRepo, index, state, now }: DeferralsRun): DeferralsOutcome {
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
function ingestDeferralFile(file: string, { state, now, rowRepo, batch, report }: DeferralFileRun): DeferralFileResult | null {
  try {
    return { next: ingestDeferralLog({ file, entry: state.files[file], now }, { rowRepo, batch, report }) };
  } catch (error) {
    report.failed.push(`${file}: ${(error as Error).message}`);
    return null;
  }
}

function ingestDeferralLog(asked: Parameters<typeof readDeferralLog>[0], { rowRepo, batch, report }: DeferralSink): FileState | null {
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
function readDeferralLog({ file, entry, now }: DeferralLogRead) {
  const stat = statSync(file);
  const bytes = readFileSync(file);
  const plan = planRead({ entry, stat: { size: bytes.length, mtimeMs: stat.mtimeMs }, now, headMatches: () => !entry || fingerprint(bytes.subarray(0, entry.headBytes)) === entry.headHash });
  if (plan.action === "skip") return null;
  const start = entry && plan.action === "resume" ? entry.offset : 0;
  const text = bytes.subarray(start, bytes.lastIndexOf(NEWLINE) + 1).toString("utf8");
  const consumed = Buffer.byteLength(text);
  return { spans: parseDeferralLog(text, file), next: deferralStateAfter({ entry, stat, bytes, start, consumed, now }), reread: plan.reason };
}

/**
 * The state a deferral log is left in once its whole lines from `start` are read.
 * @param reading the state the read began from, the file's stat, its bytes, where the read began, and what it consumed
 * @param reading.entry what the state held for the file, or undefined
 * @param reading.stat the file's size and modification time
 * @param reading.bytes the file's bytes
 * @param reading.start the byte the read began at
 * @param reading.consumed the bytes read
 * @param reading.now the time of the run
 */
function deferralStateAfter({ entry, stat, bytes, start, consumed, now }: DeferralStateReading): FileState {
  const head = start === 0 ? bytes.subarray(0, Math.min(HEAD_BYTES, consumed)) : null;
  return {
    offset: start + consumed, size: bytes.length, mtimeMs: stat.mtimeMs, firstReadAt: entry?.firstReadAt ?? now, settleAt: null, carry: { session: null, owner: null, lastAt: null, used: [] },
    headBytes: head ? head.length : (entry?.headBytes ?? 0), headHash: head ? fingerprint(head) : (entry?.headHash ?? fingerprint(Buffer.alloc(0))),
  };
}
