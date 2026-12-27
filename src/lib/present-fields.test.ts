import { test } from "node:test";
import assert from "node:assert/strict";
import { presentFields } from "./present-fields.ts";
import { presentFields as githubPresentFields } from "../../plugins/github/present-fields.ts";

test("a field given as null is left out, the others are kept, and only the first level is read", () => {
  for (const read of [presentFields, githubPresentFields]) {
    assert.deepEqual(read({ a: null, b: 0, c: "", d: false, e: { f: null } }), { b: 0, c: "", d: false, e: { f: null } });
    assert.deepEqual([read(null), read(undefined), read("text"), read(7)], [null, undefined, "text", 7], "what is no object is answered as it is");
  }
});
