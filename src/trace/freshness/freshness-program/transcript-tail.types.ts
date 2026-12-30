import type { TranscriptRecord } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";

/** A parsed record of a transcript, with the time it was written. */
export type TimedRecord = { at: number; record: TranscriptRecord };

/** What a tail read takes: the time a record may be at most, and which records it wants. */
export type Wanted = { by: number; wanted: (record: TranscriptRecord) => boolean };
