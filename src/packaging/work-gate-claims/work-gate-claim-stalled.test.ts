/**
 * Only the reading's own `nudgedAt > lastMoveAt` separates a release from a fresh nudge.
 * `backlog` goes with the `answer:` label, because `answer:` is not a state a row can stay in.
 * A branch already on origin keeps its tree when released, because the respawn's claim would refuse over that branch.
 * An action cause is re-offered no more than once per window.
 * The clean-tree check reads the branch's tip as well as HEAD: the fourth reading is the branch's, not HEAD's.
 * `adopt` is the only way into a tree another session stamped, and the ordinary claim refuses one.
 * A state directory that cannot be read is the "could not ask" case, where the older rules stay.
 * A VOIDED line takes back one delivery and only the one it names.
 */
import { afterEach, test } from "node:test";

import assert from "node:assert/strict";

import { claimRecordComment } from "../../row-claim-program.ts";

import { claimRecordOf } from "../../claims/claim-record.ts";

import { decidedBy } from "../../decisions/decided-by.ts";

import { forgetActivation } from "../../plugins/active.ts";

import { BRANCH, WORKTREE, ago, claim, iso, said } from "../../work-gate/claim-stalled/claim-stalled-fixture.ts";

afterEach(() => forgetActivation());

test("#2470 the claim record round-trips through the REAL writer, and a RELEASE record is not a claim", () => {
  const record = claimRecordOf([said({ minutesAgo: 500 }), claim(300)]);
  assert.deepEqual([record?.branch, record?.worktree, record?.author], [BRANCH, WORKTREE, "a11ign-ai-workers"]);
  assert.equal(record?.at, ago(300));
  const released = { body: claimRecordComment({ session: "worker-7", released: true }), createdAt: iso(ago(10)), author: { login: "x" } };
  assert.equal(claimRecordOf([claim(300), released]), null, "the NEWEST record is a release, so nobody holds it -- the older claim must not be read");
  assert.equal(claimRecordOf([said({ minutesAgo: 5 })]), null, "no record at all (a dispatch, or a claim that named neither): cannot say when it was claimed");
});

test("a decided-by marker names the session that wrote it, and a text without one names nobody", () => {
  assert.equal(decidedBy("no marker here"), null);
  assert.equal(decidedBy("x\n\n<!-- decided-by: worker-7 -->"), "worker-7", "the run-less spelling plugins/github/wrapper/gh writes when it has no run id");
});

test("a claim whose comment has no author, left out or `null` as GitHub answers for a deleted account, is read with no author", () => {
  const written = claim(300);
  for (const author of [`,"author":null`, ""]) {
    const comment = JSON.parse(`{"body":${JSON.stringify(written.body)},"createdAt":${JSON.stringify(written.createdAt)}${author}}`);
    assert.equal(claimRecordOf([comment])?.author, null, author);
  }
});
