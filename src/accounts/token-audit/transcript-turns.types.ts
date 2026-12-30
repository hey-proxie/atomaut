import type { Turn } from "../token-audit.types.ts";

/** Reads one transcript record as a Turn, or `null` when it is not one; `seen` holds the ids already counted in the file. */
export type TurnReader = (record: TranscriptRecord, seen: Set<string>) => Turn | null;

/** The counts of one call, by the product's own field names. */
export type UsageFields = Readonly<Record<string, unknown>>;

/** One line of a transcript, as far as either product's reader looks: `payload` is codex's, `message` and `requestId` are claude's. */
export type TranscriptRecord = {
  type?: unknown; timestamp?: unknown; requestId?: unknown;
  payload?: { response_id?: unknown; turn_id?: unknown; usage?: UsageFields };
  message?: { id?: unknown; model?: unknown; usage?: UsageFields & { output_tokens_details?: UsageFields } };
};
