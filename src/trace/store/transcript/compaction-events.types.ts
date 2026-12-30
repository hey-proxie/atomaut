import type { TranscriptRecord } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { Owner } from "../turn-reading.types.ts";

/** A transcript record with its position in the read and its time. */
export type IndexedRecord = { index: number; at: number; record: TranscriptRecord };

/** The inputs of the compaction events of a read. */
export type CompactionsInput = { records: IndexedRecord[]; session: string; owner: Owner; transcript: string };
