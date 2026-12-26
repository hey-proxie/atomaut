/** an open issue as `gh issue list --json number,title,body,labels,blockedBy` returns it */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- blockedBy is null when GitHub gives none and left out when the edges were not read; the listing passes both through (plugins/github/rows/reports/audit-reads.ts) and ghTrackerReader casts it to this
export type StockRow = { number: number, title?: string, body?: string, labels?: ({ name?: string } | string)[], blockedBy?: { nodes?: { number?: number, state?: string }[] } | null };
/** one raw timeline entry; only `labeled` ones are read */
export type TimelineEvent = { event?: string, created_at?: string, label: { name?: string } | null };
/** THE SEAM: each member THROWS for a refused read */
export type TrackerReader = { listRows: () => StockRow[], timeline: (number: number) => TimelineEvent[] };
/**
 * `since` is when the stock label was applied; `unreadableWait` is whether a `Waiting-for:` line outside the grammar is what the row is parked on
 */
export type UnwaitedRow = { number: number, title: string, state: string, since: number, unreadableWait: boolean };
/** The stock rows at one reading, or the reads that could not be made. */
export type UnwaitedStock = { status: "read", count: number, rows: UnwaitedRow[] } | { status: "unknown", reads: string[] };
/** The open rows as listed, or the read that could not be made. */
export type RowListing = { rows: StockRow[] } | { unknown: UnwaitedStock };
/** The reader and the time of a stock reading. */
export type UnwaitedStockReadOptions = { reader: TrackerReader; now: number; };
/** The candidate rows and the reader and time they are aged with. */
export type AgeCandidatesOptions = { candidates: StockRow[]; reader: TrackerReader; now: number; };
