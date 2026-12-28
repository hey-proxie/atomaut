import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "./present.ts";

test("a value that is there is given back as it is, an empty one too", () => {
  const row = { name: "a" };
  assert.equal(present(row, "the row"), row);
  assert.deepEqual([present(0, "a count"), present("", "a text"), present(false, "a flag")], [0, "", false]);
});

test("a value that is missing is an error that says what was expected", () => {
  const rows = new Map([["a", 1]]);
  assert.throws(() => present(rows.get("b"), "the row named b"), { message: "expected the row named b, and there is none" });
  assert.throws(() => present(null, "the head"), { message: "expected the head, and there is none" });
});
