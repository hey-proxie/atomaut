import type { LedgerEntry } from "../readings/wakes-per-row.ts";
import type { Carry } from "./ingest/ingest-state.types.ts";
import type { TraceEvent } from "./store/event-types.ts";
import type { carriedOf } from "./store/transcript/carried-state.ts";
import type { settledReadOf } from "./store/transcript/settled-boundary.ts";
import type { placeWakes } from "./store/transcript/wake-placing.ts";
import type { callsBeforeOf } from "./store/turn-reading/calls-before.ts";

/** The inputs of one transcript read: its text, its file, the ledger, the row repository, the carried state and the time. */
export type TranscriptInput = { text: string; file: string; ledger: LedgerEntry[]; rowRepo: string; carry?: Carry; now?: number };

/** What one transcript read gives: its session, events, and what the next read carries on from. */
export type TranscriptRead = { session: string; events: TraceEvent[]; unreadable: number; carry: Carry; consumed: number; held: number; settleAt: number | null; namedLate: boolean };

/** The inputs of the turns and compactions of a read: the read, the transcript's path, its placed wakes, the state carried in and the row repository. */
export type TurnEventsInput = { read: ReturnType<typeof settledReadOf>; file: string; wakes: ReturnType<typeof placeWakes>; carried: ReturnType<typeof carriedOf>; rowRepo: string; };

/** The inputs of one read's result: the read, the state carried in as given and as defaulted, the placed wakes and the turns. */
export type ResultInput = { read: ReturnType<typeof settledReadOf>; carry?: Carry; carried: ReturnType<typeof carriedOf>; wakes: ReturnType<typeof placeWakes>; turns: { events: TraceEvent[]; calls: ReturnType<typeof callsBeforeOf> }; };
