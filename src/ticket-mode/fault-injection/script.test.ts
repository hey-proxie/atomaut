// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the script's own function, on an unknown name, so no scenario runs; nothing reaches the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { faultInjection } from "./command.ts";

test("node scripts/fault-injection.ts --scenario <unknown> exits 2 and names the scenarios", async () => {
  const { code, stderr } = await faultInjection(["nope"]);
  assert.equal(code, 2);
  assert.match(stderr, /no scenario named nope; the scenarios are linear-5xx, herdr-killed/);
});
