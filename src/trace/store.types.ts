import type { Carry } from "./ingest/ingest-state.types.ts";
import type { LedgerEntry } from "../readings/wakes-per-row.ts";
import type { Rec } from "../ticket-mode/outcomes/jsonl-records.types.ts";
import type { MessageGroup, Owner } from "./store/turn-reading.types.ts";
import type { TraceEvent } from "./store/event-types.ts";

/** What a subject of a cause key is: a row, a pull request, and the repository of the pull request (`null` for the primary). */
export type Subject = { row: number | null; pr: number | null; repo: string | null };

/** The rows or pull requests a cause key names when it names several. */
export type SubjectNumbers = { rows?: number[]; prs?: number[] };

/** The inputs of one transcript read: its text, its file, the ledger, the row repository, the carried state and the time. */
export type TranscriptInput = { text: string; file: string; ledger: LedgerEntry[]; rowRepo: string; carry?: Carry; now?: number };

/** What one transcript read gives: its session, events, and what the next read carries on from. */
export type TranscriptRead = { session: string; events: TraceEvent[]; unreadable: number; carry: Carry; consumed: number; held: number; settleAt: number | null; namedLate: boolean };

/** The inputs of placing a wake's ledger entry: the ledger, the session and the row repository. */
export type PlacedWakeInput = { ledger: LedgerEntry[]; session: string; rowRepo: string };

/** The inputs of the settled boundary of a read: its records, its messages, where the last complete record ends, and the time. */
export type BoundaryInput = { records: Rec[]; groups: MessageGroup[]; end: number; now: number };

/** Where a read settles: the boundary before which everything is settled, the messages held back, and when the youngest settles. */
export type Boundary = { boundary: number; held: MessageGroup[]; settleAt: number | null };

/** The inputs of keeping the messages whole at a boundary. */
export type KeepInput = { records: Rec[]; groups: MessageGroup[]; boundary: number };

/** A transcript record with its position in the read and its time. */
export type IndexedRecord = { index: number; at: number; record: any };

/** The inputs of the compaction events of a read. */
export type CompactionsInput = { records: IndexedRecord[]; session: string; owner: Owner; transcript: string };

/** What of an `otel-receiver.ts` `api_request` the join reads (the store holds it under `kind: "api_request"`). */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- api_request lines on disk hold querySource as null (the request names no source) and as an absent key (a line written before the field), and both are kept
export type SummaryRequest = { kind?: string; id: string; at: number; sessionId: string | null; querySource?: string | null; model: string | null;
  usage: { input: number | null; output: number | null; cacheRead: number | null; cacheCreation: number | null }; };

/** The requests still to be matched to compactions, and the ids already used. */
export type MeasureState = { wanted: SummaryRequest[]; used: Set<string> };

/** The key the turns of a store are summed under. */
export type CostBy = "day" | "row" | "cause" | "session";

/** The turns summed under one key: their number, how many were unpriced, and their dollars at both rates. */
export type CostRow = { key: string; turns: number; unpriced: number; usd: number; usdAtClientRate: number };

/** The rows by key and the total of a cost report. */
export type CostReport = { rows: CostRow[]; total: CostRow };

/** A turn with its dollars at both rates, each `null` when it has no price. */
export type PricedTurn = { usd: number | null; atClient: number | null };

/** The rows and pull requests asked about. */
export type RowsAndPrs = { rows: number[]; prs: number[] };
