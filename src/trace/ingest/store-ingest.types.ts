/**
 * The types of `store-ingest.ts`: the reports of an ingest, and the inputs and outputs of its readers.
 */

import type { LedgerEntry } from "../../readings/wakes-per-row.ts";
import type { GhCallsReport } from "../shell-commands/gh-calls.types.ts";
import type { TraceEvent } from "../store.ts";
import type { TraceIndex } from "../store/trace-index.types.ts";
import type { IngestState } from "./ingest-state.types.ts";
import type { ByteMeter } from "./store-ingest/byte-range.ts";
import type { DeferralsReport } from "./store-ingest/deferral-logs.types.ts";
import type { FoundTranscript } from "./store-ingest/transcript-files.types.ts";
import type { OutcomesReport } from "./wake-outcome-settling.types.ts";

/** What one ingest run reports: the counts, the failures and the state it began from. */
export type IngestReport = { read: number; codexRead: number; unchanged: number; bytesRead: number; unreadableLines: number; failed: string[]; reread: string[]; heldBack: number; added: number;
  coldStart: string | null; firstRunAt: number; firstRunSince: number; indexRebuilt?: string; ghCalls?: GhCallsReport; deferrals?: DeferralsReport; outcomes?: OutcomesReport; };

/** What an ingest run leaves: its report and the state it reached. */
export type IngestResult = IngestReport & { state: IngestState; };

/** The inputs of an ingest run: the roots, the wake ledger and the store. */
export type IngestRun = { root: string; codexRoot: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; index: TraceIndex; state: IngestState; coldStart: string | null; now?: number; };

/** The counts an ingest keeps while it reads the transcripts. */
export type TranscriptCounts = { read: number; unchanged: number; unreadableLines: number; heldBack: number; codexRead: number; };

/** The accumulators of a run over the transcripts: the bytes, the events, the reasons for a re-read and the counts. */
export type TranscriptSink = { meter: ByteMeter; batch: TraceEvent[]; reread: string[]; counts: TranscriptCounts; };

/** The inputs of reading every transcript of an ingest, and the accumulators it fills. */
export type TranscriptReading = TranscriptSink & { sources: (FoundTranscript & { kind: "claude" | "codex"; })[]; state: IngestState; ledger: LedgerEntry[]; rowRepo: string; now: number; };
