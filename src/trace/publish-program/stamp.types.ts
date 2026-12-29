import type { WantedRow } from "../github-reads/recent-closed-rows.types.ts";

/** A row page's drawing: the input it was drawn from (its issue's `updated_at`) and when it was drawn. */
export type DrawnRow = { input: string; at: number };

/** The stamp of a publication: when it ran, the head of each repository it read, and the row pages it drew. */
export type Stamp = { at: number; heads: Record<string, string>; rows: Record<string, DrawnRow> };

/** The inputs of the stamp's rows: the rows wanted, the pages this run has, the stamp of the last publication, and the time. */
export type RowsToStampInput = { wanted: WantedRow[]; pages: { file: string; held: boolean }[]; stamp: Stamp | null; now: number };
