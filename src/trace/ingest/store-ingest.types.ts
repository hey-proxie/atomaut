/**
 * The types of `store-ingest.ts`: the reports of an ingest, and the inputs and outputs of its readers.
 */
import type { Stats } from "node:fs";
import type { LedgerEntry } from "../../readings/wakes-per-row.ts";
import type { GhCallsReport } from "../shell-commands/gh-calls.types.ts";
import type { IngestState, Carry, FileState } from "./ingest-state.types.ts";
import type { TraceEvent, eventsOfTranscript } from "../store.ts";
import type { TraceIndex } from "../store/trace-index.types.ts";
import type { OutcomesReport } from "./wake-outcome-settling.types.ts";
import type { ByteMeter } from "./store-ingest.ts";
import type { planRead } from "./ingest-state.ts";

/** What one ingest run reports: the counts, the failures and the state it began from. */
export type IngestReport = { read: number; codexRead: number; unchanged: number; bytesRead: number; unreadableLines: number; failed: string[]; reread: string[]; heldBack: number; added: number;
  coldStart: string | null; firstRunAt: number; firstRunSince: number; indexRebuilt?: string; ghCalls?: GhCallsReport; deferrals?: DeferralsReport; outcomes?: OutcomesReport; };

/** What one run of the deferral logs reports. */
export type DeferralsReport = { read: number; unchanged: number; absent: string[]; failed: string[]; spans: number; reread: string[]; added: number; };

/** The inputs of a run over the deferral logs. */
export type DeferralsRun = { logs: string[]; rowRepo: string; index: TraceIndex; state: IngestState; now: number; };

/** What an ingest run leaves: its report and the state it reached. */
export type IngestResult = IngestReport & { state: IngestState; };

/** The pass a transcript was read by, and whether its read was re-run from byte 0. */
export type TranscriptPassResult = { pass: TranscriptPass; reread: string | null; };

/** The outputs of a run over the deferral logs: its report and the state it reached. */
export type DeferralsOutcome = { report: DeferralsReport; state: IngestState; };

/** Where the events and the report of a deferral log go. */
export type DeferralSink = { rowRepo: string; batch: TraceEvent[]; report: DeferralsReport; };

/** One deferral log to ingest, with the state and the time of the run. */
export type DeferralFileRun = DeferralSink & { state: IngestState; now: number; };

/** The state a deferral log reached, or `null` when it was not changed. */
export type DeferralFileResult = { next: FileState | null; };

/** One deferral log to read from the state it was left in. */
export type DeferralLogRead = { file: string; entry: FileState | undefined; now: number; };

/** The reading of a deferral log, used to work out the state it is left in. */
export type DeferralStateReading = { entry: FileState | undefined; stat: { mtimeMs: number; }; bytes: Buffer; start: number; consumed: number; now: number; };

/** The inputs of an ingest run: the roots, the wake ledger and the store. */
export type IngestRun = { root: string; codexRoot?: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; index: TraceIndex; state: IngestState; coldStart?: string | null; now?: number; };

/** The roots of the transcripts an ingest looks at, and the earliest modification time read. */
export type TranscriptRoots = { root: string; codexRoot: string | null; since: number; };

/** The counts an ingest keeps while it reads the transcripts. */
export type TranscriptCounts = { read: number; unchanged: number; unreadableLines: number; heldBack: number; codexRead: number; };

/** A transcript found under a root, with its stat. */
export type FoundTranscript = { file: string; stat: Stats; };

/** The directory entry and the bounds of a walk over the transcripts. */
export type TranscriptWalk = { path: string; since: number; depth: number; };

/** The accumulators of a run over the transcripts: the bytes, the events, the reasons for a re-read and the counts. */
export type TranscriptSink = { meter: ByteMeter; batch: TraceEvent[]; reread: string[]; counts: TranscriptCounts; };

/** The inputs of reading every transcript of an ingest, and the accumulators it fills. */
export type TranscriptReading = TranscriptSink & { sources: (FoundTranscript & { kind: "claude" | "codex"; })[]; state: IngestState; ledger: LedgerEntry[]; rowRepo: string; now: number; };

/** One transcript to read from the state it was left in. */
export type TranscriptRead = { file: string; kind: "claude" | "codex"; stat: { size: number; mtimeMs: number; }; entry: FileState | undefined; ledger: LedgerEntry[]; rowRepo: string; now: number; };

/** The inputs of one read of a transcript from a byte, with its carry. */
export type TranscriptReadFrom = { file: string; kind: "claude" | "codex"; size: number; start: number; carry: Carry | null; ledger: LedgerEntry[]; rowRepo: string; now: number; meter: ByteMeter; };

/** The parser of a transcript's text: the reader of one session kind. */
export type TranscriptReader = (input: Parameters<typeof eventsOfTranscript>[0]) => ReturnType<typeof eventsOfTranscript>;

/** The result of one pass over a transcript: the bytes it read, where it started and what it parsed. */
export type TranscriptPass = { bytes: Buffer; start: number; result: ReturnType<typeof eventsOfTranscript>; };

/** The plan of a read, the state it was made from, and the reader of a pass from a byte. */
export type TranscriptPassPlan = { plan: ReturnType<typeof planRead>; entry: FileState | undefined; readFrom: (start: number, carry: Carry | null) => TranscriptPass; };

/** The state a transcript is left in once a pass has read it. */
export type TranscriptStateReading = { entry: FileState | undefined; stat: { size: number; mtimeMs: number; }; now: number; result: TranscriptPass["result"]; bytes: Buffer; start: number; };

/** A range of a file to read, and the counter its bytes are added to. */
export type RangeRead = { file: string; start: number; end: number; meter: ByteMeter; };
