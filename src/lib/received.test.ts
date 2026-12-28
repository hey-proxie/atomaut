/** The one turn of `null` and a key left out into one "nothing", at the place an answer is received. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { namingUnreadable, withoutNulls } from "./received.ts";
import type { Answer } from "./received.types.ts";


const older: unknown = { held: null, version: "1", kept: null };

test("a named key that holds null is left out, and every other key stays as it came", () => {
  assert.deepEqual(withoutNulls(older as Answer, ["held", "version"]), { version: "1", kept: null });
  assert.deepEqual(withoutNulls({ kept: "x" } as Answer, ["held"]), { kept: "x" });
});

test("a null named as a failed read says why, and a key left out stays left out", () => {
  assert.deepEqual(namingUnreadable(older as Answer, { held: "the record cannot be read" }), { held: { unreadable: "the record cannot be read" }, version: "1", kept: null });
  assert.deepEqual(namingUnreadable({ kept: "x" } as Answer, { held: "the record cannot be read" }), { kept: "x" });
});
