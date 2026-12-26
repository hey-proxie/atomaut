// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileOverlapReason, declaredRegionFiles, pr } from "../row-claim-file-overlap-rule/row-claim-file-overlap-fixture.ts";

test("#462's own acceptance shape: a CONSTRUCTED overlap refuses, naming the other PR and the files", () => {
  const { reason } = fileOverlapReason(
    ["packages/agent-org/src/pulls/merge-guard.ts"],
    [pr(406, ["packages/agent-org/src/pulls/merge-guard.ts", "packages/worker-fleet/src/cli-flags.test.ts"])],
  );
  assert.ok(reason);
  assert.match(reason as string, /#406/);
  assert.match(reason as string, /packages\/agent-org\/src\/pulls\/merge-guard\.ts/);
});

test("#462's own POSITIVE CONTROL: remove the overlap and it goes quiet", () => {
  const { reason } = fileOverlapReason(
    ["packages/agent-org/src/row-claim.ts"],
    [pr(406, ["packages/agent-org/src/pulls/merge-guard.ts"])],
  );
  assert.equal(reason, null);
});

test("an empty MY-files list is never folded into a false overlap -- nothing to compare, not a collision", () => {
  const { reason } = fileOverlapReason([], [pr(406, ["packages/agent-org/src/pulls/merge-guard.ts"])]);
  assert.equal(reason, null);
});

test("no other open PRs at all is silent -- the common case", () => {
  const { reason } = fileOverlapReason(["packages/agent-org/src/row-claim.ts"], []);
  assert.equal(reason, null);
});

test("CHANGESET FILES ARE EXCLUDED on both sides -- two PRs each adding their own do not collide", () => {
  const { reason } = fileOverlapReason(
    [".changeset/my-entry.md", "packages/agent-org/src/row-claim.ts"],
    [pr(406, [".changeset/their-entry.md"])],
  );
  assert.equal(reason, null, "the only shared PATH PREFIX is .changeset/, and the files themselves differ "
    + "-- this must not read as an overlap");
});

test("a changeset entry with the SAME filename on both sides still does not collide -- changesets are excluded outright", () => {
  const { reason } = fileOverlapReason(
    [".changeset/same-name.md"],
    [pr(406, [".changeset/same-name.md"])],
  );
  assert.equal(reason, null);
});

test("AN EMPTY OTHER-PR FILE LIST IS REPORTED, never folded into 'no conflict' -- #462's own finding", () => {
  const { reason, emptyOtherPrs } = fileOverlapReason(
    ["packages/agent-org/src/row-claim.ts"],
    [pr(500, [])],
  );
  assert.equal(reason, null, "a zero-file PR alone must not become a hard refusal on its own");
  assert.deepEqual(emptyOtherPrs, [500]);
});

test("a zero-file PR does not hide a REAL overlap with a different PR examined after it", () => {
  const { reason, emptyOtherPrs } = fileOverlapReason(
    ["packages/agent-org/src/row-claim.ts"],
    [pr(500, []), pr(406, ["packages/agent-org/src/row-claim.ts"])],
  );
  assert.ok(reason);
  assert.match(reason as string, /#406/);
  assert.deepEqual(emptyOtherPrs, [500]);
});

test("MUTATION target: the overlap check compares actual paths, not merely counts", () => {
  const { reason } = fileOverlapReason(
    ["packages/agent-org/src/row-claim.ts"],
    [pr(406, ["packages/agent-org/src/pulls/merge-guard.ts"])],
  );
  assert.equal(reason, null);
});

test("#941: a zero-declaration row's Region, read through the REAL parser, now overlaps an open PR under it", () => {
  // eslint-disable-next-line unicorn/prefer-default-parameters -- declaredRegionFiles answers null, not undefined, and a default parameter would not turn null into the empty list
  const { reason } = fileOverlapReason(declaredRegionFiles("## Region\n\n```\npackages/control/ansible/\n```\n") ?? [], [pr(950, ["packages/control/ansible/lab-reset.yml"])]);
  assert.match(reason ?? "", /overlaps #950, which already touches: packages\/control\/ansible\/lab-reset\.yml/);
});

test("#941: ...and a directory does not overlap a file BESIDE it, or one that merely shares its spelling", () => {
  const { reason } = fileOverlapReason(["packages/control/ansible/"],
    [pr(951, ["packages/control/src/fleet.mjs", "packages/control/ansible.md"])]);
  assert.equal(reason, null);
});
