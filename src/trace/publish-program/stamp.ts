/**
 * The stamp of the last complete publication: when it ran, the heads it read and the row pages it drew.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isShaped } from "../../lib/shaped.ts";
import type { DrawnRow, RowsToStampInput, Stamp } from "./stamp.types.ts";

export const STAMP_FILE = ".published.json";

/** A stamp's rows, or none: a stamp from before row pages were remembered has no `rows`, and none means every row is drawn again. */
const stampedRows = (rows: unknown): Record<string, DrawnRow> => Object.fromEntries(Object.entries(rows ?? {}).filter((entry): entry is [string, DrawnRow] => isDrawnRow(entry[1])));

const isDrawnRow = (row: unknown): row is DrawnRow => isShaped<DrawnRow>(row) && typeof row.input === "string" && Number.isFinite(row.at);

/**
 * The stamp of the last COMPLETE publication. Absent is `null`; unreadable is also `null`, on purpose: the safe direction of "I cannot tell" is to regenerate.
 *
 * @param out the directory the pages are published into
 */
export function readStamp(out: string): Stamp | null {
  const path = join(out, STAMP_FILE);
  if (!existsSync(path)) return null;
  return parseStamp(path);
}

function parseStamp(path: string): Stamp | null {
  try {
    const stamp = JSON.parse(readFileSync(path, "utf8"));
    return Number.isFinite(stamp.at) && typeof stamp.heads === "object" && stamp.heads !== null ? { at: stamp.at, heads: stamp.heads, rows: stampedRows(stamp.rows) } : null;
  } catch (error) {
    console.error(`publish: ${path} is unreadable (${(error as Error).message}); regenerating`);
    return null;
  }
}

/**
 * The rows a stamp remembers: each row page that is in place and has an input, with the time it was DRAWN (a held page keeps its old time, so the day's bound is on the drawing and not on the last look).
 *
 * @param options the stamp's inputs
 * @param options.wanted the row pages wanted this run
 * @param options.pages the pages of this run, and whether each one is still in place
 * @param options.stamp the stamp of the last complete publication
 * @param options.now the time of the run
 */
export function rowsToStamp({ wanted, pages, stamp, now }: RowsToStampInput): Record<string, DrawnRow> {
  const placed = new Map(pages.map(({ file, held }) => [file, held]));
  const kept = wanted.filter(({ row, input }) => input !== null && placed.has(`row-${row}.html`));
  return Object.fromEntries(kept.map(({ row, input }) => [row, { input: input as string, at: placed.get(`row-${row}.html`) ? (stamp?.rows[row] as DrawnRow).at : now }]));
}
