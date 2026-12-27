/**
 * Pull requests of the other tracked repository, tagged with its key: the claim's readings, the release, and the text of the order.
 */
import { afterEach, test } from "node:test";

import assert from "node:assert/strict";

import { performRelease } from "../../wake/ci-class-and-spares/claim-releases.ts";

import { forgetActivation } from "../../plugins/active.ts";

import { STALL, releaseHost } from "./claim-stalled-fixture.ts";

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
