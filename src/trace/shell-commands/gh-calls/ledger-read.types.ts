/**
 * The types of `ledger-read.ts`.
 */

import type { FileState } from "../../ingest/ingest-state.types.ts";
import type { TraceEvent } from "../../store.ts";

/** One ledger file as it is read: its file, the state it was last read to, and the time. */
export type LedgerRead = { file: string; entry: FileState | undefined; now: number; };

/** The state of one ledger after a read: the bytes and the file's stat, where the read started and stopped, and when it settles. */
export type StateAfterRead = { bytes: Buffer; stat: { mtimeMs: number }; entry: FileState | undefined; now: number; start: number; consumed: number; settleAt: number | null; };

/** The calls one ledger's text holds, and how many of its lines did not parse. */
export type LedgerCalls = { calls: TraceEvent[]; skipped: number; };
