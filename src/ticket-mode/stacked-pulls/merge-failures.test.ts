/** module: what a merge of a blocker's branch into a run's branch says when git fails it. The pool's git is the stand-in, so no program is started. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { gitStandIn } from "../pool/fixtures/git-stand-in.test.support.ts";
import { mergeBaseIn } from "./stack-rebase/merge-base-in.ts";

const OURS = "a".repeat(40);
const THEIRS = "b".repeat(40);

test("A11-150: a merge that fails with no file left unmerged is no conflict: it is reported with git's own words, and tried again", async () => {
  const git = gitStandIn(() => ({ head: OURS, branch: "ticket", refs: { "origin/blocker": THEIRS }, merge: { unmerged: [] } }));
  const result = await mergeBaseIn({ git, worktree: "/work/ticket", own: "ticket", base: { branch: "blocker", sha: THEIRS } });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.reason, /^could not be merged: Command failed: git /);
  assert.equal("conflict" in result, false, "no file is named, so no worker is woken to resolve one");
});
