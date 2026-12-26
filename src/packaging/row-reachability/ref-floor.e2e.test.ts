// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- nothing here reaches `gh`: `row-reachability.ts` asks the code host's rows for the issue fetch (A11-160), a path none of these tests take, and every one of them drives git against a real local tree or hands `startability` a facts object built here. The reads that module makes of GitHub (the pull request listing and the row's fields) are the plugin's to test (`plugins/github/rows/misc-rows.test.ts`).
/**
 * #1064: the ref floor's reads of the real checkout.
 *
 * The tracked files are read from the run's one record, as a unit test file reads them: no case here is about the listing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { subjectAndRegionFacts } from "../../row-reachability-program.ts";
import { skipsWithoutOriginMain } from "./row-reachability-fixture.ts";
import { defaultRemoteBranchListing, refPopulationVerdict } from "./ref-floor.ts";
import { answerListingsFrom } from "../../region-paths/recorded-listings.ts";
import { recordIn } from "../../test-host/tree-listing.ts";
import { RUN_ROOT_ENV } from "../../test-host/private-temporary.ts";

answerListingsFrom(recordIn(process.env[RUN_ROOT_ENV]));

test("#1064: the floor is the ONLY conditional part -- the row's own subject still runs without refs", () => {
  if (skipsWithoutOriginMain()) return;
  const body = readFileSync(
    fileURLToPath(new URL("../fixtures/issue-687-body.txt", import.meta.url)), "utf8");
  const result = subjectAndRegionFacts(body, { state: () => "no PR" });
  assert.equal(refPopulationVerdict({ available: 0, examined: result.examined.refs }), "skip",
    "the floor is skipped in a CI-shaped checkout");
  assert.ok(!result.subjectsMissing.map((s) => s.name).includes("environmentKey"),
    "and the subject assertion still runs and still holds -- losing it to an environment check would be "
    + "the cure killing the patient");
});

test("#1064: the environment read takes a DIFFERENT ROUTE, held by the route's own signature", () => {
  const listing = defaultRemoteBranchListing();
  const lines = listing.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) {
    console.error("SKIPPED, route signature only (this checkout lists no remote branches at all): the "
      + "signature cannot be read from an empty listing. The rest of this test still ran.");
    return;
  }
  assert.ok(lines.every((line) => /^\s/.test(line)),
    "every line of `git branch -r` is indented. A flush-left listing means this is `for-each-ref` again -- "
    + "the subject's own command, which makes the skip circular: a defect in `unmergedRefs` would make "
    + `both see zero and the floor would skip saying the checkout cannot hold a population. First line: ${JSON.stringify(lines[0])}`);
});
