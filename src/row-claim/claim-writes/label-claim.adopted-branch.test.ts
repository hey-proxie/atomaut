/** Tests of `label-claim.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import type { RefusedClaim } from "../../packaging/index.types.ts";
import { noGh, SPLIT_BRANCH,splitClaimWorld } from "../../packaging/row-claim/row-claim-session-eligibility.test.support.ts";
import type { AdoptedClaim } from "../../packaging/row-claim/row-claim-session-eligibility.types.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { claimRow } from "./label-claim.ts";

afterEach(() => forgetActivation());

test("#2769 claimRow FORWARDS `adoptedBranch` to B4 -- the flag reaches the check that reads it, not only the function that owns it", () => {
  splitClaimWorld();
  const refused = claimRow(2760, "worker-2760", { run: noGh as never, moveStatus: () => ({ moved: true }) });
  assert.equal(refused.claimed, false);
  assert.match((refused as RefusedClaim).reason, /overlaps #2766/, "CONTROL: without it the claim is refused by B4");
  splitClaimWorld();
  const adopted = claimRow(2760, "worker-2760", { run: noGh as never, moveStatus: () => ({ moved: true }), adoptedBranch: SPLIT_BRANCH });
  assert.doesNotMatch(String((adopted as AdoptedClaim).reason ?? ""), /overlaps|B4/, "B4 no longer refuses the adopted branch's own PR");
});
