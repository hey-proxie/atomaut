// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname as dirOf, join as joinPath } from "node:path";
import { SNAPSHOT_DIR } from "../../board/board-snapshot.ts";
import { commonGitDirOf, snapshotDirFor } from "../../board/board-snapshot-scope.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { fakeGitFs, REPO_WITH_WORKTREES } from "./board-snapshot-fixture.ts";

test("#1352 DONE-WHEN 2: the snapshot directory is IDENTICAL from two different worktrees, and it is the primary's", () => {
  const fromA = snapshotDirFor("/wts/wt-a", REPO_WITH_WORKTREES);
  const fromB = snapshotDirFor("/wts/wt-b", REPO_WITH_WORKTREES);
  assert.equal(fromA, "/repo/runs/board-snapshots");
  assert.equal(fromB, fromA);
  assert.equal(snapshotDirFor("/repo", REPO_WITH_WORKTREES), fromA, "and the primary resolves to the same place");
  assert.equal(commonGitDirOf("/wts/wt-a", REPO_WITH_WORKTREES), "/repo/.git");
});

test("#1352: a relative gitdir resolves against the worktree, a gitdir with no commondir is its own, and no .git is the root", () => {
  const fs = fakeGitFs({ files: { "/wts/rel/.git": "gitdir: ../../repo/.git/worktrees/rel\n", "/repo/.git/worktrees/rel/commondir": "../..\n",
    "/wts/lone/.git": "gitdir: /elsewhere/gitdir\n" } });
  assert.equal(commonGitDirOf("/wts/rel", fs), "/repo/.git");
  assert.equal(commonGitDirOf("/wts/lone", fs), "/elsewhere/gitdir");
  assert.equal(commonGitDirOf("/nowhere", fs), null);
  assert.equal(snapshotDirFor("/nowhere", fs), "/nowhere/runs/board-snapshots");
});

test("#1352: the REAL SNAPSHOT_DIR is the git common dir's checkout plus runs/board-snapshots -- asked of git itself", () => {
  const common = execFileSync("git", ["-C", HOME_CHECKOUT, "rev-parse", "--path-format=absolute", "--git-common-dir"],
    { encoding: "utf8", env: sandboxGitEnv() }).trim();
  assert.equal(SNAPSHOT_DIR, joinPath(dirOf(common), "runs", "board-snapshots"),
    "a second derivation: git's own answer, not this module's reading of git's files");
  assert.ok(SNAPSHOT_DIR.startsWith("/"), "absolute, so it cannot depend on where a script was launched");
});
