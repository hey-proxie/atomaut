/** Tests of `release-record.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { claimRecordOf } from "../../../claims/claim-record.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { claimRecordComment } from "../../../row-claim-program.ts";
import { ago, BRANCH, claim, iso,said, WORKTREE } from "../../../work-gate/claim-stalled/claim-stalled-fixture.ts";

afterEach(() => forgetActivation());

test("#2470 the claim record round-trips through the REAL writer, and a RELEASE record is not a claim", () => {
  const record = claimRecordOf([said({ minutesAgo: 500 }), claim(300)]);
  assert.deepEqual([record?.branch, record?.worktree, record?.author], [BRANCH, WORKTREE, "a11ign-ai-workers"]);
  assert.equal(record?.at, ago(300));
  const released = { body: claimRecordComment({ session: "worker-7", released: true }), createdAt: iso(ago(10)), author: { login: "x" } };
  assert.equal(claimRecordOf([claim(300), released]), null, "the NEWEST record is a release, so nobody holds it -- the older claim must not be read");
  assert.equal(claimRecordOf([said({ minutesAgo: 5 })]), null, "no record at all (a dispatch, or a claim that named neither): cannot say when it was claimed");
});
