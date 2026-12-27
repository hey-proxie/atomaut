/** The types of reading-report.ts. */
import type { RowReading, Transcript } from "./index.types.ts";
import type { UnplacedWake } from "./wake-placement.types.ts";

/** A window of merge times, in milliseconds. */
export type ReportWindow = { from: number; to: number; };

/** The mean wakes per row of one UTC day by merge time, with the rows it covers. */
export type DailyMean = { day: string; rows: number; mean: number; };

/** The count of ledger lines that have no transcript wake. */
export type LedgerOnlyCount = { ledgerOnly: number; };

/** Everything a wakes report is made of: the window, the readings, the remainder, and the transcripts. */
export type ReportInput = {
  window: ReportWindow;
  readings: RowReading[];
  remainder: UnplacedWake[];
  transcripts: Transcript[];
  bySession: LedgerOnlyCount;
};
