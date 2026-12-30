/**
 * The types of `deferral-logs.ts`.
 */

import type { TraceEvent } from "../../store.ts";
import type { TraceIndex } from "../../store/trace-index.types.ts";
import type { FileState,IngestState } from "../ingest-state.types.ts";

/** What one run of the deferral logs reports. */
export type DeferralsReport = { read: number; unchanged: number; absent: string[]; failed: string[]; spans: number; reread: string[]; added: number; };

/** The inputs of a run over the deferral logs. */
export type DeferralsRun = { logs: string[]; rowRepo: string; index: TraceIndex; state: IngestState; now: number; };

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
