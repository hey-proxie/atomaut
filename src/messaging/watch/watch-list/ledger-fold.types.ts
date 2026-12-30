import type { LedgerLine } from "../../ledger/ledger.types.ts";

/** One watch on a thing, as the ledger folds it. */
export type Watch = { thing: string; kind: string; id: string; messageRef: string; addedAt: string; baselineHash: string; toldHash: string | null; active: boolean; ended: boolean };

/** A ledger line read for the fold, with the watches it has built so far. */
export type WatchFold<Line extends LedgerLine> = { line: Line; watches: Map<string, Watch>; };

/** A line of the watch list's own: it names the thing it is about. */
export type ThingLine = LedgerLine & { thing: string };
