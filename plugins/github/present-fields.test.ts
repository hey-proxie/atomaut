import assert from "node:assert/strict";
import { test } from "node:test";

import { presentFields } from "./present-fields.ts";

test("a field given as null is left out, the others are kept, and only the first level is read", () => {
  assert.deepEqual(presentFields({ a: null, b: 0, c: "", d: false, e: { f: null } }), { b: 0, c: "", d: false, e: { f: null } });
  assert.deepEqual([presentFields(null), presentFields(undefined), presentFields("text"), presentFields(7)], [null, undefined, "text", 7], "what is no object is answered as it is");
});
