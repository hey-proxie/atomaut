import { test } from "node:test";
import assert from "node:assert/strict";
import { WAIT_RELEASE_KINDS } from "../claim-stall/stall-causes-and-claim-readings.ts";

const WAITS: [kind: string, phrase: string][] = [
  ["not-before", "not before 2026-10-10T19:00:00Z"],
  ["answer", "an answer from product-manager"],
  ["chairman", "waiting on the chairman (needs:chairman)"],
  ["blocked-by", "waiting for #4000 to close"],
];

test("the kinds that release are exactly the four, so a new kind of wait must be added here on purpose", () => {
  assert.deepEqual([...WAIT_RELEASE_KINDS].toSorted((a, b) => (a < b ? -1 : Number(a > b))), WAITS.map(([k]) => k).toSorted((a, b) => (a < b ? -1 : Number(a > b))));
});
