/** The types of ledger-matching.ts. */
import type { LedgerEntry, SessionWake, Wake } from "./index.types.ts";

/** A wake labelled with the cause its ledger line gave it, and the time the ledger line typed it. */
export type LabelledWake = Wake & { cause: string; typedAt: number; };

/** The wakes of one session that were paired with ledger lines, and the ledger lines left over. */
export type MatchedWakes = { wakes: LabelledWake[]; unmatched: LedgerEntry[]; };

/** The inputs of recording one session's wakes: the wakes of every session, the session, its transcript wakes, the ledger, and the earliest time. */
export type RecordSessionWakesInput = { wakes: Map<string, SessionWake[]>; session: string; list: Wake[]; ledger: LedgerEntry[]; earliest: number; };
