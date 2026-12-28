import assert from "node:assert/strict";
import { test } from "node:test";

import { faultInjection } from "./command.ts";

test("node scripts/fault-injection.ts --scenario <unknown> exits 2 and names the scenarios", async () => {
  const { code, stderr } = await faultInjection(["nope"]);
  assert.equal(code, 2);
  assert.match(stderr, /no scenario named nope; the scenarios are linear-5xx, herdr-killed/);
});
