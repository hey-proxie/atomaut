import assert from "node:assert/strict";
import { test } from "node:test";

import { splitText } from "./parts.ts";

/** A character outside the Basic Multilingual Plane (U+1F600), which JavaScript holds as a surrogate pair of two code units. */
const FOUR_BYTE_CHARACTER = String.fromCodePoint(0x1_f6_00);

test("splitText: a line longer than the limit is cut at the limit, a surrogate pair is never halved, and nothing is lost", () => {
  const tall = "y".repeat(10);
  assert.deepEqual(splitText(tall, 4), ["yyyy", "yyyy", "yy"]);
  assert.deepEqual(splitText("ab\ncd\nef", 5), ["ab\ncd", "ef"]);
  const pairs = FOUR_BYTE_CHARACTER.repeat(5);
  for (const part of splitText(pairs, 3)) assert.ok(!/[\uD800-\uDBFF]$/.test(part) && !/^[\uDC00-\uDFFF]/.test(part), "a pair was cut in half");
  assert.equal(splitText(FOUR_BYTE_CHARACTER.repeat(5), 3).join(""), pairs);
  assert.deepEqual(splitText("short"), ["short"]);
  assert.deepEqual(splitText(`${"z".repeat(3)}\n\n${"w".repeat(3)}`, 4), ["zzz\n", "www"]);
});
