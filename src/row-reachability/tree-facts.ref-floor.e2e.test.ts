/** Tests of `tree-facts.ts`. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { refPopulationVerdict } from "../packaging/row-reachability/ref-floor.ts";
import { skipsWithoutOriginMain } from "../packaging/row-reachability/row-reachability-fixture.ts";
import { answerListingsFrom } from "../region-paths/recorded-listings.ts";
import { RUN_ROOT_ENV } from "../test-host/private-temporary.ts";
import { recordIn } from "../test-host/tree-listing.ts";
import { subjectAndRegionFacts } from "./tree-facts.ts";

answerListingsFrom(recordIn(process.env[RUN_ROOT_ENV]));

test("#1064: the floor is the ONLY conditional part -- the row's own subject still runs without refs", () => {
  if (skipsWithoutOriginMain()) return;
  const body = readFileSync(
    fileURLToPath(new URL("../packaging/fixtures/issue-687-body.txt", import.meta.url)), "utf8");
  const result = subjectAndRegionFacts(body, { state: () => "no PR" });
  assert.equal(refPopulationVerdict({ available: 0, examined: result.examined.refs }), "skip",
    "the floor is skipped in a CI-shaped checkout");
  assert.ok(!result.subjectsMissing.map((s) => s.name).includes("environmentKey"),
    "and the subject assertion still runs and still holds -- losing it to an environment check would be "
    + "the cure killing the patient");
});
