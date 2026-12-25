import type { openStore, TraceEvent } from "./store.ts";
import type { emptyState } from "./ingest-state.ts";
import type { FileState, IngestState } from "./ingest-state.types.ts";

/** What one ingest of the gh ledgers read, skipped, failed and added, and what it re-keyed. */
export type GhCallsReport = { read: number; unchanged: number; absent: string[]; failed: string[]; calls: number; skippedLines: number; heldBack: number; bytes: number; reread: string[];
  added: number; rekeyed: number; };

/** The inputs of one ingest of the gh ledgers: the ledger files, the open store, the saved state, the time, and whether stored unkeyed calls are re-keyed. */
export type GhCallsInput = { ledgers: string[]; store: ReturnType<typeof openStore>; state: IngestState; now: number; rekey?: boolean; };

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

/** The inputs of the calls summary of the held ledger lines: the events, and the lines held back. */
export type GhCallLinesInput = { events: TraceEvent[]; held?: TraceEvent[]; };

/** The fields a test's fixture line of the gh ledger is written with. */
export type LineFields = { time: string, account?: string, resource?: string, cost?: string | number, command?: string, workspace?: string, caller?: string, sessionId?: string };

/** The fields a test's fixture turn is made with: the time the turn ended, and the transcript it was read from. */
export type TurnFields = { iso: string; transcript: string };

/** The fields a test finds a call by: the pool it spent, when that matters. */
export type FindFields = { resource?: string };

/** Whether an ingest in a test re-keys the stored unkeyed calls. */
export type RekeyOption = { rekey: boolean };

/** The fixture a gh-calls test builds: the root, one ledger per account, the store, the saved state, and a run of the ingest. */
export type GhCallsHost = { root: string; ledgers: Record<"workers" | "leads" | "absent", string>; store: ReturnType<typeof openStore>; state: { current: ReturnType<typeof emptyState> }; run: (now: number, files?: string[]) => GhCallsReport; };
