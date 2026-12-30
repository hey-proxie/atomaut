import type { mainColour } from "../org-watch/main-colour-reading.ts";

/** One row of the weekly table: what is measured, its 9 September baseline, its target, and which direction is the improvement. */
export type MetricRow = { key: string; label: string; baseline: string; target: string; better: "up" | "down"; };

/** The reading of `main` that the watch reports on. */
export type MainColourReading = ReturnType<typeof mainColour>;

/** The arguments the watch accepts: whether it prints the weekly table instead of the hourly report. */
export type WatchArguments = { weekly: boolean; };

/** A measured figure for the table: the value, the number examined, the period covered, and what it is a fraction of. */
export type Figure = { value: string | null; examined: number; window: string; denominator: string; note: string; };

/** The fields a caller gives to build a figure; the denominator and the note default to empty. */
export type FigureFields = { value: string | null; examined: number; window: string; denominator?: string; note?: string; };

/** The red hours over the page, as a value and the note that says how it was read. */
export type RedHoursFigure = { value: string; note: string; };

/** The reading of `main` that the watch report is built from. */
export type WatchReading = { colour: MainColourReading };
