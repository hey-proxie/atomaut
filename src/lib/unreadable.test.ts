/** The read that failed, named: a fact says it was not read, and is never taken for one nobody asked for. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { factOf, isUnreadable, readOrNull } from "./unreadable.ts";

test("a read that gave nothing is a fact that says what could not be read", () => {
  assert.deepEqual(factOf(null, "the release runs"), { unreadable: "the release runs" });
  assert.deepEqual(factOf([], "the release runs"), [], "an empty list is a true answer");
  assert.equal(factOf(0, "the count"), 0, "and so is zero");
});

test("a failed read is told from an answer and from a fact nobody asked for", () => {
  assert.ok(isUnreadable({ unreadable: "the release runs" }));
  for (const answer of [undefined, null, 0, "", [], { runs: [] }]) assert.equal(isUnreadable(answer), false);
});

test("a reading takes the answer, or null for the read that failed", () => {
  assert.equal(readOrNull({ unreadable: "the release runs" }), null);
  assert.deepEqual(readOrNull(factOf(["a"], "the names")), ["a"]);
});
