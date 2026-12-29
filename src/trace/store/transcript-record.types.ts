import type { TranscriptMessage, TranscriptRecord } from "../../ticket-mode/outcomes/jsonl-records.types.ts";

/** A record of an assistant message that carries its usage: what a turn is built from. */
export type MessageRecord = TranscriptRecord & { message: TranscriptMessage & { id: string; }; };
