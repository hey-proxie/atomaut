import assert from "node:assert/strict";
import { test } from "node:test";

import { freePortBeside } from "./free-port-beside.test.support.ts";

test("HEY-665: a port that is already taken is picked again, until one is not", async () => {
  const answers = [41_001, 41_002, 41_003];
  assert.equal(await freePortBeside([41_001, 41_002], async () => answers.shift() ?? 0), 41_003);
});

test("HEY-665: with no pick of its own it answers a port of this host", async () => {
  const port = await freePortBeside([]);
  assert.ok(port > 0 && port < 65_536, String(port));
});
