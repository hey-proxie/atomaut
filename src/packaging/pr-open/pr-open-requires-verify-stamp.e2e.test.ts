// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a throwaway git repository and its own `verify.mjs`; nothing reaches GitHub
/**
 * The defaults the unit tests of `pr-open-requires-verify-stamp.test.ts` stand in for: the gate's own git, and the shell that runs the project's check.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { VERIFY_STATE, withVerifyStamps } from "../../specs/verify-stamp.ts";
import { BODY, realProject } from "../verify-stamp/verify-stamp-project.test.support.ts";

const draft = (headRefOid: string) => ({ isDraft: true, headRefOid, body: BODY });

test("END TO END: the gate finds the real linked worktree at a draft's head and reads its stamp through the project's check", () => {
  const project = realProject();
  const head = project.commit("one");
  const [unstamped] = withVerifyStamps([draft(head)], { checkout: project.checkout });
  assert.equal(unstamped.verifyStamp.state, VERIFY_STATE.RED);
  assert.match(unstamped.verifyStamp.reasons[0], /no stamp/);
  project.stamp(head);
  const [stamped] = withVerifyStamps([draft(head)], { checkout: project.checkout });
  assert.deepEqual(stamped.verifyStamp, { state: VERIFY_STATE.GREEN, reasons: [], project: "fixture-project" });
});

test("END TO END: a git that refuses is a red stamp that says what git said, never a tree that was not found", () => {
  const checkout = join(temporaryDirectory("verify-stamp-no-repo-"), "plain");
  mkdirSync(checkout);
  writeFileSync(join(checkout, "package.json"), JSON.stringify({ scripts: { verify: "node verify.mjs" } }));
  const [refused] = withVerifyStamps([draft("f".repeat(40))], { checkout });
  assert.equal(refused.verifyStamp.state, VERIFY_STATE.RED);
  assert.match(refused.verifyStamp.reasons[0], /the stamp could not be read: git -C .* worktree list --porcelain failed: .*not a git repository/);
});
