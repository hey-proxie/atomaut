import type { IngestState } from "../ingest/ingest-state.types.ts";
import type { TraceEvent } from "../store.ts";
import type { TraceIndex } from "../store/trace-index.types.ts";

/** What one ingest of the gh ledgers read, skipped, failed and added, and what it re-keyed. */
export type GhCallsReport = { read: number; unchanged: number; absent: string[]; failed: string[]; calls: number; skippedLines: number; heldBack: number; bytes: number; reread: string[];
  added: number; rekeyed: number; };

/** The inputs of one ingest of the gh ledgers: the ledger files, the store's index, the saved state, and the time. */
export type GhCallsInput = { ledgers: string[]; index: TraceIndex; state: IngestState; now: number; };

/** The result of one ingest of the gh ledgers: its report, and the state to save after the append. */
export type GhCallsResult = { report: GhCallsReport; state: IngestState; };

/** What one read of the ledgers needs: the saved state, the time, and the batch, report and files it adds to. */
export type IngestRun = { state: IngestState; now: number; batch: Map<string, TraceEvent>; report: GhCallsReport; files: IngestState["files"]; };

/** The batch and the report one ledger's calls are added to. */
export type LedgerSink = { batch: Map<string, TraceEvent>; report: GhCallsReport; };

/** The turn that follows a call's session at a time: the first turn of that session after it, if the store holds one. */
export type TurnLookup = (session: string, at: number) => TraceEvent | undefined;

/** The fields a test's fixture line of the gh ledger is written with. */
export type LineFields = { time: string; account?: string; resource?: string; cost?: string | number; command?: string; workspace?: string; caller?: string; sessionId?: string };

/** The fields a test's fixture turn is made with: the time the turn ended, and the transcript it was read from. */
export type TurnFields = { iso: string; transcript: string };

/** The fields a test finds a call by: the pool it spent, when that matters. */
export type FindFields = { resource?: string };
