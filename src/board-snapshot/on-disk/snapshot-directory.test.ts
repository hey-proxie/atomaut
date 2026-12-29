import assert from "node:assert/strict";
import { test } from "node:test";

import { fakeGitFs, REPO_WITH_WORKTREES } from "../../packaging/board-snapshot/board-snapshot-fixture.ts";
import { commonGitDirectoryOf, snapshotDirectoryFor } from "./snapshot-directory.ts";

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
