import type { Rec } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { MessageGroup } from "../turn-reading.types.ts";

/** The inputs of the settled boundary of a read: its records, its messages, where the last complete record ends, and the time. */
export type BoundaryInput = { records: Rec[]; groups: MessageGroup[]; end: number; now: number };

/** Where a read settles: the boundary before which everything is settled, the messages held back, and when the youngest settles. */
export type Boundary = { boundary: number; held: MessageGroup[]; settleAt: number | null };

/** The inputs of keeping the messages whole at a boundary. */
export type KeepInput = { records: Rec[]; groups: MessageGroup[]; boundary: number };
