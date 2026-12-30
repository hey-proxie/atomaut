/** Tests of `tree-facts.ts`. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { refFloorSkipped, refPopulationVerdict,remoteRefsBesidesMain } from "../packaging/row-reachability/ref-floor.ts";
import { skipsWithoutOriginMain } from "../packaging/row-reachability/row-reachability-fixture.ts";
import { subjectAndRegionFacts } from "./tree-facts.ts";

test("#719 REGRESSION: #687's real body, whose Region misses environmentKey's actual file", () => {
  if (skipsWithoutOriginMain()) return;
  const body = readFileSync(
    fileURLToPath(new URL("../packaging/fixtures/issue-687-body.txt", import.meta.url)), "utf8");
  const result = subjectAndRegionFacts(body, { state: () => "no PR" });
  assert.ok(result.examined.symbols > 0, "the fixture must actually name a symbol, or this proves nothing");
  const available = remoteRefsBesidesMain();
  if (!refFloorSkipped(available)) {
    assert.notEqual(refPopulationVerdict({ available, examined: result.examined.refs }), "vacuous",
      `this checkout holds ${available} remote-tracking branch(es) besides main, so a zero here means the `
      + "search read no population -- the same 'proves nothing' the symbol floor beside it guards against");
  }
  const missing = result.subjectsMissing.map((s) => s.name);
  assert.ok(!missing.includes("environmentKey"),
    "environmentKey has been on main all along (packages/lab/src/training/capture-cache.mjs); reporting "
    + `it missing is the exact bug this row fixes. Reported missing: ${JSON.stringify(missing)}`);
});
