/**
 * The diff record's rows: how a tick row is told apart, how the rows are read in file order, and how one is appended.
 */
import { existsSync, readFileSync } from "node:fs";
import type { LastRecordedTick, RecordRowPosition } from "./diff-record.types.ts";

/**
 * A TICK row is the one a tick wrote, which has no `kind`; a window row (`gap`, `refused`, `stop`) names its kind.
 * @param row the record row to classify
 */
export const isTickRow = (row: any) => row.kind === undefined;

/**
 * DISTINCT ticks recorded, so a row written twice would still count once. `t0Ms` leaves out a tick that began BEFORE the window opened: the live
 * tap's directory can hold a file from an earlier marker. This counts every recorded tick and decides nothing about gaps: whether a gap resets the
 * 1,440 is for the close row to say.
 * @param rows the rows of the diff record, in file order
 * @param t0Ms the window's T0 in UTC milliseconds, or 0 for no window; earlier ticks are left out
 * @returns the number of distinct ticks
 */
export const ticksRecorded = (rows: any[], t0Ms: number = 0): number => new Set(rows.filter((row) => isTickRow(row) && row.tickMs >= t0Ms).map((row) => row.tickMs)).size;

/**
 * The record's last TICK row at or after `t0Ms`, which is where the next tick starts. `null` for a record with no tick yet.
 * @param recordPath the diff record's path
 * @param t0Ms the window's T0 in UTC milliseconds, 0 when there is no window
 * @returns the last tick's UTC milliseconds and boot id, or null
 */
export function lastRecorded(recordPath: string, t0Ms: number = 0): LastRecordedTick | null {
  const ticks = readRecordRows(recordPath).filter((row) => isTickRow(row) && row.tickMs >= t0Ms);
  if (ticks.length === 0) return null;
  const { tickMs, bootId = null } = ticks.at(-1);
  return { tickMs, bootId };
}

/**
 * Every row of the diff record, in file order. A line that is not JSON REFUSES, naming its number: the record is the window's evidence, and
 * a reader that skipped a line it could not parse would count fewer ticks than were recorded and say nothing.
 * @param recordPath the diff record's path
 * @returns the rows, in file order
 */
export function readRecordRows(recordPath: string): any[] {
  if (!existsSync(recordPath)) return [];
  return readFileSync(recordPath, "utf8").split("\n").flatMap((line, index) => (line.trim() === "" ? [] : [parsedRecordRow(line, { index, recordPath })]));
}

function parsedRecordRow(line: string, { index, recordPath }: RecordRowPosition) {
  try {
    return JSON.parse(line);
  } catch (error) {
    throw new Error(`REFUSING: line ${index + 1} of the diff record ${recordPath} is not JSON, so the ticks recorded cannot be counted`, { cause: error });
  }
}
