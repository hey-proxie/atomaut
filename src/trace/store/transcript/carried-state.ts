/**
 * What one read of a transcript leaves for the next one, so that a resumed read sees every event as a whole read would.
 */
import type { Rec } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { Carry } from "../../ingest/ingest-state.types.ts";
import { doesHoldToolResult } from "../turn-reading/message-records.ts";

/** How long a consumed ledger line is remembered: it must exceed wakes-per-row's `LEDGER_LEAD_MS` (10 min), the window in which a later wake could claim it again. */
export const LEDGER_MEMORY_MS = 60 * 60 * 1000;

/**
 * What a carried read leaves for the next one, each piece at its default when the read carried nothing: the session, the wake in force, its last time, the lines it spent,
 * and the calls its first message follows.
 * @param carry the read before this one, or left out for a read from byte 0
 * @returns the carried pieces, defaulted
 */
export function carriedOf(carry?: Carry) {
  return {
    session: carry?.session ?? null,
    owner: carry?.owner ?? null,
    lastAt: carry?.lastAt ?? null,
    used: carry?.used ?? [],
    previous: carry?.previous ?? null,
    sinceCall: carry?.sinceCall ?? [],
  };
}

/** What of `records` a later read needs to time the call its first message follows: the last assistant record and the user records after it, bare of what they said. */
export function sinceLastAssistant(records: Rec[]): Rec[] {
  const from = Math.max(0, records.findLastIndex(({ record }) => record?.type === "assistant"));
  return records.slice(from).filter(({ at, record }) => !Number.isNaN(at) && (record?.type === "assistant" || record?.type === "user")).map(bareRecord);
}

/** `whole` with only what timing reads of it: its time, its type, and whether it answers a tool call. */
function bareRecord(whole: Rec): Rec {
  const { record } = whole;
  const answers = record.type === "user" && doesHoldToolResult(record) ? [{ type: "tool_result" }] : [];
  return { ...whole, record: { type: record.type, message: { content: answers } } };
}
