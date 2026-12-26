// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
import { test } from "node:test";
import assert from "node:assert/strict";
import { commonGitDirectoryOf, snapshotDirectoryFor } from "../../board/board-snapshot-scope.ts";
import { fakeGitFs, REPO_WITH_WORKTREES } from "./board-snapshot-fixture.ts";

test("#1352 DONE-WHEN 2: the snapshot directory is IDENTICAL from two different worktrees, and it is the primary's", () => {
  const fromA = snapshotDirectoryFor("/wts/wt-a", REPO_WITH_WORKTREES);
  const fromB = snapshotDirectoryFor("/wts/wt-b", REPO_WITH_WORKTREES);
  assert.equal(fromA, "/repo/runs/board-snapshots");
  assert.equal(fromB, fromA);
  assert.equal(snapshotDirectoryFor("/repo", REPO_WITH_WORKTREES), fromA, "and the primary resolves to the same place");
  assert.equal(commonGitDirectoryOf("/wts/wt-a", REPO_WITH_WORKTREES), "/repo/.git");
});

test("#1352: a relative gitdir resolves against the worktree, a gitdir with no commondir is its own, and no .git is the root", () => {
  const fs = fakeGitFs({ files: { "/wts/rel/.git": "gitdir: ../../repo/.git/worktrees/rel\n", "/repo/.git/worktrees/rel/commondir": "../..\n",
    "/wts/lone/.git": "gitdir: /elsewhere/gitdir\n" } });
  assert.equal(commonGitDirectoryOf("/wts/rel", fs), "/repo/.git");
  assert.equal(commonGitDirectoryOf("/wts/lone", fs), "/elsewhere/gitdir");
  assert.equal(commonGitDirectoryOf("/nowhere", fs), null);
  assert.equal(snapshotDirectoryFor("/nowhere", fs), "/nowhere/runs/board-snapshots");
});
