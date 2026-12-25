/**
 * One handler per block kind: it takes the lines and the cursor, and returns `[html, nextIndex]` when it claims the line or `null` when it does not, so `toHtml` is a loop over handlers.
 */
export type BlockHandler = (lines: string[], cursor: number) => [string, number] | null;

/** Whether a line still belongs to the run of lines being read. */
export type LinePredicate = (line: string) => boolean;
