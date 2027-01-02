/** HEY-693: what the hold after removals says of what failed. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { QueueHead } from "../board-view/queue-head.types.ts";
import { failedWords, heldNote, removalHold } from "./held-removals.ts";

const named = (...names: string[]) => names.map((name) => ({ job: "unit", name }));

test("HEY-693: three tests are named and the rest counted, each by its short name", () => {
  assert.equal(failedWords({ tests: named("a", "b", "c") }), "a, b, c (unit)");
  assert.equal(failedWords({ tests: named("middleware/test_x.py::test_a", "b (m.C.b)", "c", "d", "e") }), "test_a, b, c, and 2 more (unit)");
});

test("HEY-693: a job whose log names no test stands in place of one, and the newest removal's jobs when nothing was read", () => {
  assert.equal(failedWords({ tests: [...named("a"), { job: "lint" }], jobs: ["lint"] }), "a, lint (unit)");
  assert.equal(failedWords({ tests: [{ job: "lint" }], jobs: ["other"] }), "lint");
  assert.equal(failedWords({ jobs: ["middleware"] }), "middleware");
  assert.equal(failedWords({}), "");
});

test("HEY-693: the card says what it is and what ends it, and says trouble with the hold instead when there is some", () => {
  assert.equal(heldNote(3, {}), "Held: removed from the merge queue 3 times. To go on, push to it, or end the hold with `release_pr` and a reason.");
  assert.equal(heldNote(4, { jobs: ["unit"] }, "could not be held from the queue (HTTP 403)"), "removed from the merge queue 4 times, by unit, and could not be held from the queue (HTTP 403)");
});

test("HEY-693: a person's hold stands over the record of the removals, which still counts", () => {
  const held: QueueHead = { head: "h", step: "held", removals: 3 };
  assert.equal(removalHold({ head: "h", step: "named", removals: 3, holding: { before: held } }), held);
  assert.equal(removalHold(held), held);
  assert.equal(removalHold({ head: "h", step: "round", removals: 1 }), undefined);
  assert.equal(removalHold(undefined), undefined);
});
