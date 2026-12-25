/**
 * The shapes a route is written in: the route and its row, the provider's answers and probabilities, the dependencies a route reads, and the row id and log-line helpers the route modules share.
 */
import type { RouteRow } from "./route-shapes.types.ts";

export const ID_PREFIX = "row-";
/**
 * The decision log's id for a row: `row-<n>` for the first tracker's, `row-<key>-<n>` for another's -- the spelling its worker is named by.
 * @param row the row, read for its tracker key and its number
 * @param row.key the tracker key of another tracker's row, absent for the first tracker's
 * @param row.number the row's number
 */
export const idOf = ({ key, number }: Pick<RouteRow, "key" | "number">): string => `${ID_PREFIX}${key === undefined || key === "" ? "" : `${key}-`}${number}`;

/**
 * A log line as a value, or `undefined` for one that is not JSON (a half-written tail): `decisionsIn` skips it, so one bad line does not stop the count.
 * @param line one line of a log
 */
export function jsonOrNothing(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
