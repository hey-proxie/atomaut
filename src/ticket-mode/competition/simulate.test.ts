import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { SCENARIOS } from "./scenarios.ts";
import { PLAN, simulateCommand } from "./simulate.ts";

test("HEY-641: the simulator prints each case and the comparison with the ordinary strategy, every line marked simulated", async () => {
  const out = join(temporaryDirectory("competition-simulate-"), "nested", "kept");
  let printed = "";
  assert.equal(await simulateCommand(["--out", out], (text) => { printed += text; }), 0);
  const lines = printed.trimEnd().split("\n");
  assert.deepEqual(lines.filter((line) => !line.startsWith("[simulated]")), []);
  assert.match(printed, /- winner: .* -> winner b \(/);
  assert.match(printed, /- equal-size: .* -> person \(/);
  for (const { name, shows } of SCENARIOS) assert.equal(lines.filter((line) => line.startsWith(`[simulated] - ${name}: ${shows} -> `)).length, 1, name);
  assert.ok(lines.includes("[simulated] The ordinary strategy: 20 of 40 cases passed, $40.00 in all"), printed);
  assert.ok(lines.includes("[simulated] The competitive strategy: 28 of 40 cases passed, $112.00 in all"), printed);
  assert.ok(lines.includes("[simulated] Verdict: **better**"), printed);
  const kept = readdirSync(out).toSorted(compareCodeUnits);
  assert.deepEqual(kept, ["plan.json", "report.json", "report.md", "results.json"]);
  const read = (name: string) => readFileSync(join(out, name), "utf8");
  assert.deepEqual(JSON.parse(read("plan.json")), PLAN);
  assert.equal(PLAN.maxMedianCostRise, 2.5);
  assert.match(read("report.json"), /"mode": "simulated"/);
  const { cases, trials } = JSON.parse(read("results.json"));
  assert.deepEqual([cases[0], trials[0].taskCommit], ["case-01", "01".padStart(40, "0")]);
});

test("HEY-641: without --out the simulator prints the same comparison and keeps nothing", async () => {
  let printed = "";
  assert.equal(await simulateCommand([], (text) => { printed += text; }), 0);
  assert.match(printed, /\[simulated\] Verdict: \*\*better\*\*/);
});
