/** The types of reading-report.ts. */
import type { RowReading, Transcript, UnreadClaims } from "./index.types.ts";
import type { UnplacedWake } from "./wake-placement.types.ts";

/** A window of merge times, in milliseconds. */
export type ReportWindow = { from: number; to: number; };

/** The mean wakes of one row-set: null when unmeasured. */
export type WakesPerRow = { mean: number | null; };

/** The figures a before or after comparison reads: the mean wakes per row, and the bytes per wake. */
export type ReadingFigures = { wakesPerRow: WakesPerRow; bytesPerWake: number | null; };

/** The mean wakes per row of one UTC day by merge time, with the rows it covers. */
export type DailyMean = { day: string; rows: number; mean: number; };

/** The daily means of the measured rows, as a before window reads them. */
export type DailyReadings = { daily: Pick<DailyMean, "mean">[]; };

/** The count of ledger lines that have no transcript wake. */
export type LedgerOnlyCount = { ledgerOnly: number; };

/** Everything a wakes report is made of: the window, the readings, the remainder, the transcripts, and the sources it could not read. */
export type ReportInput = {
  window: ReportWindow;
  readings: RowReading[];
  remainder: UnplacedWake[];
  transcripts: Transcript[];
  bySession: LedgerOnlyCount;
  codexRollouts: number | null;
  unreadClaims: UnreadClaims[];
  unreadInstances: number;
};
