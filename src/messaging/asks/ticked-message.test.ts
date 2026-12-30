import assert from "node:assert/strict";
import { test } from "node:test";

import { TICK } from "./ticked-message.ts";

test("the tick is the one check-mark character (U+2705) the chat already shows on resolved asks", () => {
  assert.deepEqual([...TICK].map((character) => character.codePointAt(0)), [0x27_05]);
});
