// @ts-check
/**
 * A row as the fake rows hold one, for a test to seed and for the operations that create one.
 */

import type { FakeRow, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import { iso } from "../rows/code-host-rows-port.ts";

/**
 * A row with nothing on it, open, created now.
 * @param world the world whose clock stamps the row
 * @param number the row's number
 * @param over the fields that replace the defaults
 */
export function fakeRow(world: FakeRowsWorld, number: number, over: Partial<FakeRow> = {}): FakeRow {
  return { number, title: `Row ${number}`, body: "", state: "OPEN", labels: [], createdAt: iso(world), closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null, ...over };
}
