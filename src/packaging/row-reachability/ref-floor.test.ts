// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- nothing here reaches `gh`: `row-reachability.ts` asks the code host's rows for the issue fetch (A11-160), a path none of these tests take, and every one of them drives git against a real local tree or hands `startability` a facts object built here. The reads that module makes of GitHub (the pull request listing and the row's fields) are the plugin's to test (`plugins/github/rows/misc-rows.test.ts`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { subjectAndRegionFacts } from "../../row-reachability-program.ts";
import { skipsWithoutOriginMain } from "./row-reachability-fixture.ts";
import { defaultRemoteBranchListing, refFloorSkipped, refPopulationVerdict, remoteRefsBesidesMain } from "./ref-floor.ts";

test("#1064: the ref floor SKIPS where the checkout cannot hold a population, and HOLDS where it can", () => {
  assert.equal(refPopulationVerdict({ available: 0, examined: 0 }), "skip",
    "no remote-tracking branch besides main: a zero is explained by the checkout, not by the code");
  assert.equal(refPopulationVerdict({ available: 0, examined: undefined }), "skip",
    "and an absent count is the same situation, not a worse one");
  assert.equal(refPopulationVerdict({ available: 290, examined: 290 }), "held",
    "a checkout with branches, and a search that read them");
  assert.equal(refPopulationVerdict({ available: 290, examined: 0 }), "vacuous",
    "#772's case, which must still fail: `const refs = []` keeps the spelling and loses the population");
  assert.equal(refPopulationVerdict({ available: 290, examined: undefined }), "vacuous",
    "and a count that is not reported at all is not a pass");
});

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


test("#1064: the two impure halves are driven too -- the seam is not the call site", () => {
  const said: string[] = [];
  assert.equal(refFloorSkipped(0, { warn: (m: string) => { said.push(m); } }), true);
  assert.equal(said.length, 1, "and it SAYS so -- a silent skip reads as 'not applicable'");
  assert.match(said[0], /SKIPPED, ref-population floor only/);
  assert.match(said[0], /The rest of this test still ran/,
    "the message must scope itself, or a reader takes the whole test as skipped");

  said.length = 0;
  assert.equal(refFloorSkipped(290, { warn: (m: string) => { said.push(m); } }), false,
    "with a population available the floor is REACHED -- an unconditional skip is the mutation this catches");
  assert.deepEqual(said, [], "and nothing is announced when nothing was skipped");

  const refs = ["  origin/HEAD -> origin/main", "  origin/main", "  origin/agent/x", "  origin/agent/y", ""];
  assert.equal(remoteRefsBesidesMain({ run: () => refs.join("\n") }), 2,
    "main, HEAD and the blank line are excluded and the two branches counted -- an environment read that "
    + "always answers zero makes the skip permanent and nothing else here would notice");
  assert.equal(remoteRefsBesidesMain({ run: () => "  origin/HEAD -> origin/main\n  origin/main\n" }), 0,
    "and a CI-shaped checkout -- the base ref and nothing else -- is zero");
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
