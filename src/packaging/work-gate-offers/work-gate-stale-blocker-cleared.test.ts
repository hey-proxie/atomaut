/**
 * `decide` reads the wall clock for blocker-cleared, so the test pins the clock, or it passes at some hours and not others.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readRecentlyClosed } from "../../work-gate/causes/rows-blocker-cleared.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

afterEach(() => forgetActivation());

const oct4At = (hms: string, day = "2026-10-04") => Date.parse(`${day}T${hms}Z`);
const oct5At = (iso: string) => oct4At(iso, "2026-10-05");
const BOUND = oct5At("02:02:42");
/** A listing as the read returns it, trimmed: sorted by `updatedAt` descending, with 3538's closing OLDER than anything's `updatedAt`. */
const listing = [
  { number: 3723, closedAt: "2026-10-05T22:56:16Z", updatedAt: "2026-10-05T22:56:16Z" },
  { number: 3667, closedAt: "2026-10-05T12:11:59Z", updatedAt: "2026-10-05T12:11:59Z" },
  { number: 3538, closedAt: "2026-10-04T20:31:42Z", updatedAt: "2026-10-05T03:00:00Z" },
  { number: 3532, closedAt: "2026-10-05T00:38:59Z", updatedAt: "2026-10-05T02:02:42Z" },
];
const closingsOf = (rows: object[] = listing) => recentlyClosedOver(rows).closings;
/**
 * The recently-closed read over the fake code host. `reads` counts the reads made of it.
 * @param rows the nodes the connection answers with, `null` for an answer that is no connection, or an `Error` for a refused read
 */
function recentlyClosedOver(rows: readonly object[] | null | Error) {
  const host = createFakeCodeHost();
  host.rowsWorld.gate.recentlyClosed = rows;
  let reads = 0;
  const read = host.rows!.recentlyClosedRowsOf;
  host.rows!.recentlyClosedRowsOf = (request) => { reads += 1; return read(request); };
  substituteCodeHost(host);
  return { closings: readRecentlyClosed(), reads: () => reads };
}

test("#3706 (a) the reader asks ONE read, and bounds an absent row by the OLDEST LISTED updatedAt (not the oldest closing)", () => {
  const { closings, reads } = recentlyClosedOver(listing);
  assert.equal(reads(), 1);
  assert.equal(closings?.closedNoLaterThan, BOUND);
  assert.ok(Math.min(...(closings as Map<number, number>).values()) < BOUND, "CONTROL: the oldest listed closing is NOT the bound, so the two sorts are told apart");
  assert.equal(closings?.get(3667), oct5At("12:11:59"), "the map is still a Map of closings");
});

test("#3706 (b) THE BOUND IS CHECKED, NOT TRUSTED: a listing not sorted by updatedAt, or one with an unreadable updatedAt, carries none", () => {
  const sortedByCreation = listing.toReversed();
  const noUpdated = listing.map(({ updatedAt: _dropped, ...rest }) => rest);
  const garbled = listing.map((r, i) => (i === 2 ? { ...r, updatedAt: "not a date" } : r));
  for (const [name, rows] of [["unsorted", sortedByCreation], ["no updatedAt", noUpdated], ["unreadable updatedAt", garbled], ["empty", []]] as const) {
    assert.equal(closingsOf([...rows])?.closedNoLaterThan, undefined, name);
  }
  assert.equal(closingsOf()?.closedNoLaterThan, BOUND, "CONTROL: the sorted listing does carry one");
  assert.equal(recentlyClosedOver(new Error("gh refused")).closings, null);
  assert.equal(recentlyClosedOver(null).closings, null, "#5050: an answer that is no connection is a refusal, never an empty list");
});
