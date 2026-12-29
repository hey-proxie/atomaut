import type { CostBy, CostRow } from "../store/spend/cost-report.types.ts";

/** The rows of a cost table, and their total. */
export type CostRows = { rows: CostRow[]; total: CostRow; };

/** How a cost sum was read: the grouping, the window, the store and the event count. */
export type CostReading = { by: CostBy; since: number | null; store: string; events: number; };

/** A cost table's grouping, rows and total, which `costTableLines` lays out. */
export type CostTable = { by: CostBy; rows: CostRow[]; total: CostRow; };

/** The lines a caller prints under the outcome split. */
export type OutcomeSplitExtra = { footer?: string[]; };
