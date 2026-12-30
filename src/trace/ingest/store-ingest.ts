/**
 * How one run reads the new lines of the transcripts and the deferral logs into the store, each file from the byte its ingest state says.
 */

import { attempt } from "../../lib/attempt.ts";
import type { eventsOfTranscript, TraceEvent } from "../store.ts";
import { compactionEvidence } from "../store/index-queries.ts";
import { withCompactionUsage } from "../store/spend/compaction-usage.ts";
import type { TraceIndex } from "../store/trace-index.types.ts";
import type { FileState } from "./ingest-state.types.ts";
import type { IngestResult, IngestRun, TranscriptCounts,TranscriptReading, TranscriptSink } from "./store-ingest.types.ts";
import { ByteMeter } from "./store-ingest/byte-range.ts";
import { transcriptSourcesOf } from "./store-ingest/transcript-files.ts";
import { type READERS, readTranscript } from "./store-ingest/transcript-read.ts";
import type { TranscriptRead } from "./store-ingest/transcript-read.types.ts";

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
export function ingest({ root, codexRoot, since, ledger, rowRepo, index, state, coldStart, now = Date.now() }: IngestRun): IngestResult {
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
function readEachTranscript({ sources, state, ledger, rowRepo, now, meter, batch, reread, counts }: TranscriptReading) {
  const files = { ...state.files };
  const failed: string[] = [];
  for (const found of sources) {
    const outcome = attempt(() => ingestTranscript({ file: found.file, kind: found.kind, stat: found.stat, entry: state.files[found.file], ledger, rowRepo, now }, { meter, batch, reread, counts }));
    if (outcome.ok) files[found.file] = outcome.value ?? files[found.file];
    else failed.push(`${found.file}: ${(outcome.error as Error).message}`);
  }
  return { files, failed };
}

function ingestTranscript(asked: TranscriptRead, { meter, batch, reread, counts }: TranscriptSink): FileState | null {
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
