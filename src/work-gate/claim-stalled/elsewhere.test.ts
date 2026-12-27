/**
 * Pull requests of the other tracked repository, tagged with its key: the claim's readings, the release, and the text of the order.
 */
import { afterEach, test } from "node:test";

import assert from "node:assert/strict";
import { readElsewherePrs } from "../reads.ts";

import { performRelease } from "../../wake/ci-class-and-spares.ts";

import { forgetActivation } from "../../plugins/active.ts";

import { BRANCH, NOW, STALL, iso, releaseHost } from "./claim-stalled-fixture.ts";

afterEach(() => forgetActivation());

/**
 * A key is the repository's, and `#38` alone is read as the HOME repository's: `agent-org#38` has `#38` inside it, so the bare form is "not preceded by a key".
*/
const BARE = () => new RegExp(String.raw`(^|[^\w-])#38\b`);
test("#3076 the release COMMENT wake.ts writes carries the key for a merged and for an open pull request elsewhere, and is today's for a home one", () => {
  const merged = releaseHost();
  performRelease({ ...STALL, why: "merged", mergedPr: 38, mergedPrRepoKey: "agent-org", answer: "product-manager" }, merged.deps);
  assert.match(merged.comment(), /agent-org#38 MERGED and this row stayed open/);
  assert.doesNotMatch(merged.comment(), BARE());
  const home = releaseHost();
  performRelease({ ...STALL, why: "merged", mergedPr: 2497, answer: "product-manager" }, home.deps);
  assert.match(home.comment(), /and #2497 MERGED and this row stayed open/);
  const open = releaseHost({ labels: ["in-progress", "session:worker-7"], wasNotReady: true });
  performRelease({ ...STALL, why: "gone", idleMinutes: null, nudgedAt: null, openPrs: [9, 38], openPrRepoKeys: [undefined, "agent-org"], answer: "product-manager" }, open.deps);
  assert.match(open.comment(), /#9, agent-org#38 is OPEN/);
  assert.doesNotMatch(open.comment(), BARE());
});

test("#3075 the gate reads the other repositories ONCE, by the scope enumeration's own readers, tagged with the key, and `null` when one was refused", () => {
  const scopes = [{ key: "", code: { repo: "a11ign/a11ign" }, tracker: { repo: "a11ign/a11ign" } }, { key: "agent-org", code: { repo: "a11ign/agent-org" }, tracker: null }];
  const asked: (string | undefined)[] = [];
  const run = (arguments_: string[], repository?: string) => {
    asked.push(repository);
    // eslint-disable-next-line unicorn/prefer-minimal-ternary -- the two replies differ in shape (a merged pull request carries its merge time), so the ternary chooses the whole reply
    return JSON.stringify(arguments_.includes("merged") ? [{ number: 7, headRefName: "agent/x-1", mergedAt: iso(NOW) }] : [{ number: 38, headRefName: BRANCH }]);
  };
  const read = readElsewherePrs({ scopes, run: run as never })!;
  assert.deepEqual(asked, ["a11ign/agent-org", "a11ign/agent-org"], "only the OTHER repository is asked, once per list");
  assert.deepEqual(read.open, [{ number: 38, headRefName: BRANCH, repoKey: "agent-org", repo: "a11ign/agent-org" }]);
  assert.equal(read.merged![0].repoKey, "agent-org");
  assert.equal(readElsewherePrs({ scopes: [scopes[0]], run: run as never }), undefined, "CONTROL: a project with one code repository has no `elsewhere`, and asks nothing");
  const refused = readElsewherePrs({ scopes, run: (() => { throw new Error("HTTP 403"); }) as never })!;
  assert.deepEqual([refused.open, refused.merged], [null, null], "a refusal is `null`, never `[]`");
});
