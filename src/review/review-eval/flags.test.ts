import assert from "node:assert/strict";
import { test } from "node:test";

import { parseRequire } from "./flags.ts";

test("parseRequire: N/M, and nothing else is read as a requirement", () => {
  assert.deepEqual(parseRequire("9/11"), { need: 9, of: 11 });
  for (const bad of ["9", "nine/11", "12/11", "0/0", "9/11/2", ""]) assert.throws(() => parseRequire(bad), /--require/, bad);
});
