/** Tests of `row-pulls.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { crossRef } from "../../../packaging/row-claim-own-pr-health-rule/declared-delivery.test.support.ts";
import { dependenciesOf,fakeWorld, pullOf } from "../../../packaging/row-claim-own-pr-health-rule/own-pr-health-fixture.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { deliveredRowsDeclaredBy, lookupDeliveringPr } from "./row-pulls.ts";

afterEach(() => forgetActivation());

test("#2026: `Delivers:` is a LINE OF ITS OWN, so a row cited in prose declares nothing", () => {
  assert.deepEqual(deliveredRowsDeclaredBy("Delivers: #2000"), [2000]);
  assert.deepEqual(deliveredRowsDeclaredBy("body\n\nDelivers: #2000\n\nmore"), [2000]);
  assert.deepEqual(deliveredRowsDeclaredBy("**Delivers:** #2000"), [2000], "bolded, as PR bodies here are");
  assert.deepEqual(deliveredRowsDeclaredBy("this is the shape #2000 hit"), [],
    "a prose mention is not a declaration, which is exactly what a cross-reference cannot tell apart");
  assert.deepEqual(deliveredRowsDeclaredBy("see what it Delivers: #2000 eventually"), [],
    "and not mid-sentence either — `Acceptance:` and `Closes:` are lines of their own and so is this");
});

test("#2026: one pull request may declare more than one row, and `none` declares nothing", () => {
  assert.deepEqual(deliveredRowsDeclaredBy("Delivers: #2000, #2002"), [2000, 2002],
    "taking only the first would clear one row and hold the other with nothing to say why");
  assert.deepEqual(deliveredRowsDeclaredBy("Delivers: none -- it finishes no row"), []);
  assert.deepEqual(deliveredRowsDeclaredBy(""), []);
  assert.deepEqual(deliveredRowsDeclaredBy("Delivers: #2000\nDelivers: #2000"), [2000], "no repeats");
});

/**
 * A world where row 2000's timeline is `nodes`, and each pull request in `paths` changes the paths it names. The timeline asks for no file lists, since a hundred nested file connections have no single cursor, so the files are read off the one pull request that declared.
 * @param nodes the cross-references the timeline returns for row 2000
 * @param paths the changed paths of each pull request, keyed by its number
 */
function oneDelivery(nodes: object[], paths: Record<number, string[]> = {}) {
  const world = fakeWorld();
  world.rules.crossReferences.set(`${world.repo}#2000`, nodes);
  for (const [number, files] of Object.entries(paths)) pullOf(world, Number(number), { files });
  return world;
}

test("#2026: the timeline is the CANDIDATE set and the declaration is the filter", () => {
  const nodes = [
    {}, {},
    crossRef({ number: 2011, state: "MERGED", body: "Delivers: #2000\n" }),
    crossRef({ number: 2030, state: "MERGED", body: "mentions #2000 in prose" }),
    crossRef({ number: 2044, state: "MERGED", body: "also mentions #2000" }),
  ];
  const world = oneDelivery(nodes, { 2011: ["packages/agent-org/host/x"], 2044: ["docs/b.md"] });
  assert.deepEqual(lookupDeliveringPr(2000, dependenciesOf(world)),
    { number: 2011, state: "MERGED", changedPaths: ["packages/agent-org/host/x"] },
    "#2030 and #2044 are real cross-references of #2000 that delivered nothing — reading the timeline "
    + "alone would have picked the last of the three");
});

test("#2026: a declaration naming ANOTHER row is not a declaration of this one", () => {
  const world = oneDelivery([crossRef({ number: 9, state: "OPEN", body: "Delivers: #2002" })], { 9: ["a.ts"] });
  assert.equal(lookupDeliveringPr(2000, dependenciesOf(world)), undefined);
});

test("#2026: nothing declaring is `undefined` and a failed lookup is `null` — different states", () => {
  const world = oneDelivery([]);
  assert.equal(lookupDeliveringPr(2000, dependenciesOf(world)), undefined);
  world.failures.set("crossReferencingPullsOf", new Error("gh: network"));
  assert.deepEqual(lookupDeliveringPr(2000, dependenciesOf(world)), { unreadable: "the pull requests that declare row 2000" },
    "an inconclusive answer must never read as 'nothing in build', which would defeat the rule");
  const refusedTimeline = oneDelivery([crossRef({ number: 2011, state: "OPEN", body: "Delivers: #2000" })], { 2011: ["a.ts"] });
  refusedTimeline.rules.crossReferences.set(`${refusedTimeline.repo}#2000`, new Error("gh: GraphQL 502"));
  assert.deepEqual(lookupDeliveringPr(2000, dependenciesOf(refusedTimeline)), { unreadable: "the pull requests that declare row 2000" }, "a timeline that cannot be read to its end is a failed lookup, not a short answer");
});

test("#2026: the timeline asks for no file lists; the files are read off the ONE pull request that declared", () => {
  const world = oneDelivery([crossRef({ number: 2011, state: "OPEN", body: "Delivers: #2000" }), crossRef({ number: 2030, state: "OPEN", body: "mentions #2000" })],
    { 2011: ["a.ts"], 2030: ["b.ts"] });
  lookupDeliveringPr(2000, dependenciesOf(world));
  assert.deepEqual(world.calls, [`crossReferencingPullsOf ${world.repo}#2000`, `changedPathsOfPull ${world.repo}#2011`],
    "one read of the candidate set, then the changed files of the declaring pull request and no other");
});
