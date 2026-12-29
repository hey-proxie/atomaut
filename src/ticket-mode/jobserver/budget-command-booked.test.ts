/** HEY-560: `atomaut budget` says what each lease has booked and what it uses */
import assert from "node:assert/strict";
import { test } from "node:test";

import { command, GB } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";

test("HEY-560: budget prints what each lease booked and uses, and --json carries it", async () => {
  const { deps, desk, out } = await command();
  desk.acquire({ pid: 2, name: "check:changed", jobs: 1, memoryBytes: 2 * GB }, () => {});
  await main([], deps);
  const lines = out[0].split("\n");
  assert.ok(lines.includes("booked: check:changed (agent-org-run-HEY_2) 2.0 GB, use not seen"), out[0]);
  await main(["--json"], deps);
  assert.deepEqual(JSON.parse(out[1]).leases, [{ name: "check:changed", unit: "agent-org-run-HEY_2", bookedBytes: 2 * GB }]);
});

test("HEY-560: the answer of an older board, with no leases, prints no booked line", async () => {
  const { deps, out } = await command({ served: false });
  await main([], deps);
  assert.doesNotMatch(out[0], /^booked:/m);
});
