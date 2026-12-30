/**
 * The claim-stall gate's readings of a claim that names no branch or worktree: evaluated, nudged, and never released by the clock.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { claimRecordOf } from "../../claims/claim-record.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { ago, claim,claimNothing, released } from "./claim-stalled-fixture.ts";

afterEach(() => forgetActivation());

test("#3407 (1) a nothing-claim round-trips through the REAL writer as a CLAIM with a null branch and worktree; a release is still `null`", () => {
  const record = claimRecordOf([claimNothing(300)]);
  assert.notEqual(record, null);
  assert.deepEqual([record?.branch, record?.worktree, record?.nothing, record?.at, record?.author], [null, null, true, ago(300), "a11ign-ai-workers"]);
  assert.equal(claimRecordOf([claimNothing(300), released(10)]), null, "CONTROL: the release spelling is not a claim, so the two spellings stay distinct");
  assert.equal(claimRecordOf([claim(300)])?.nothing, false, "CONTROL: a claim that names a branch is not a nothing-claim");
});
