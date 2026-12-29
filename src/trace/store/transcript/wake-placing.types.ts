import type { LedgerEntry } from "../../../readings/wakes-per-row.ts";
import type { Rec } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { carriedOf } from "./carried-state.ts";

/** The inputs of placing a wake's ledger entry: the ledger, the session and the row repository. */
export type PlacedWakeInput = { ledger: LedgerEntry[]; session: string; rowRepo: string };

/** The inputs of placing the wakes of a read: its settled records, the file, the ledger, the row repository and the state carried in. */
export type PlaceWakesInput = { settled: Rec[]; file: string; ledger: LedgerEntry[]; rowRepo: string; carried: ReturnType<typeof carriedOf>; };
