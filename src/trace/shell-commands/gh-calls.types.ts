import type { FileState, IngestState } from "../ingest/ingest-state.types.ts";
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

/** One ledger file as it is read: its file, the state it was last read to, and the time. */
export type LedgerRead = { file: string; entry: FileState | undefined; now: number; };

/** The state of one ledger after a read: the bytes and the file's stat, where the read started and stopped, and when it settles. */
export type StateAfterRead = { bytes: Buffer; stat: { mtimeMs: number }; entry: FileState | undefined; now: number; start: number; consumed: number; settleAt: number | null; };

/** The calls one ledger's text holds, and how many of its lines did not parse. */
export type LedgerCalls = { calls: TraceEvent[]; skipped: number; };

/** The turn that follows a call's session at a time: the first turn of that session after it, if the store holds one. */
export type TurnLookup = (session: string, at: number) => TraceEvent | undefined;

/** The inputs of the calls summary of the held ledger lines: the events, and the lines held back. */
export type GhCallLinesInput = { events: TraceEvent[]; held?: CallTotals; };

/** What some calls add up to: how many, on which pool, and the points read or taken as a floor. */
export type CallSummary = { calls: number; graphql: number; core: number; other: number; points: number; read: number; floorCalls: number; inferredPool: number; };

/** What the footer keeps of every call the store holds: counts, and no call. */
export type CallTotals = { all: number; script: number; noTurn: number; unkeyed: CallSummary; callers: Map<string, CallSummary>; accountsSince: Map<string, number>; };

/** The fields a test's fixture line of the gh ledger is written with. */
export type LineFields = { time: string; account?: string; resource?: string; cost?: string | number; command?: string; workspace?: string; caller?: string; sessionId?: string };

/** The fields a test's fixture turn is made with: the time the turn ended, and the transcript it was read from. */
export type TurnFields = { iso: string; transcript: string };

/** The fields a test finds a call by: the pool it spent, when that matters. */
export type FindFields = { resource?: string };
