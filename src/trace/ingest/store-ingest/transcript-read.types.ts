/**
 * The types of `transcript-read.ts`.
 */

import type { LedgerEntry } from "../../../readings/wakes-per-row.ts";
import type { eventsOfTranscript } from "../../store.ts";
import type { planRead } from "../ingest-state.ts";
import type { Carry,FileState } from "../ingest-state.types.ts";
import type { ByteMeter } from "./byte-range.ts";

/** The pass a transcript was read by, and whether its read was re-run from byte 0. */
export type TranscriptPassResult = { pass: TranscriptPass; reread: string | null; };

/** One transcript to read from the state it was left in. */
export type TranscriptRead = { file: string; kind: "claude" | "codex"; stat: { size: number; mtimeMs: number; }; entry: FileState | undefined; ledger: LedgerEntry[]; rowRepo: string; now: number; };

/** The inputs of one read of a transcript from a byte, with its carry. */
export type TranscriptReadFrom = { file: string; kind: "claude" | "codex"; size: number; start: number; carry?: Carry; ledger: LedgerEntry[]; rowRepo: string; now: number; meter: ByteMeter; };

/** The parser of a transcript's text: the reader of one session kind. */
export type TranscriptReader = (input: Parameters<typeof eventsOfTranscript>[0]) => ReturnType<typeof eventsOfTranscript>;

/** The result of one pass over a transcript: the bytes it read, where it started and what it parsed. */
export type TranscriptPass = { bytes: Buffer; start: number; result: ReturnType<typeof eventsOfTranscript>; };

/** The plan of a read, the state it was made from, and the reader of a pass from a byte. */
export type TranscriptPassPlan = { plan: ReturnType<typeof planRead>; entry: FileState | undefined; readFrom: (start: number, carry?: Carry) => TranscriptPass; };

/** The state a transcript is left in once a pass has read it. */
export type TranscriptStateReading = { entry: FileState | undefined; stat: { size: number; mtimeMs: number; }; now: number; result: TranscriptPass["result"]; bytes: Buffer; start: number; };
