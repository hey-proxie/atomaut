/** One engineer start as the share window counts it: its position in time, and whether the row is a product row or an org row. */
export type EngineerStart = { at: number; kind: string };

/** One engineer start as `recordEngineerStarts` returns it: the row and its kind. */
export type RecordedStart = { row: string; kind: string };
