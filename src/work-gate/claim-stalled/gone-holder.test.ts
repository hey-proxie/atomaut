/**
 * A claimed row whose holder herdr no longer lists, and the pure readings of a claim: its facts, its work at risk, and its changed files.
 */
import { afterEach, test } from "node:test";

import assert from "node:assert/strict";

import { workAtRisk, fileMove } from "../../claim-stall/stall-causes-and-claim-readings.ts";

import { forgetActivation } from "../../plugins/active.ts";

import { BRANCH, REPO, WT, ago, host } from "./claim-stalled-fixture.ts";
import type { World } from "./claim-stalled-fixture.types.ts";

afterEach(() => forgetActivation());

test("#2470 workAtRisk: dirty and unpushed are each enough, `none` needs both zero, and unreadable is its own answer", () => {
  const at = (w: World) => workAtRisk(host(w).io, { worktree: WT, branch: BRANCH, repo: REPO });
  assert.equal(at({}).state, "none");
  assert.equal(at({ unpushed: 1 }).state, "at-risk");
  assert.equal(at({ dirty: [{ file: "a", ago: 1 }] }).state, "at-risk");
  assert.equal(at({ broken: 1 }).state, "unknown", "a git that fails is not a clean tree");
  const noTree = workAtRisk(host({ worktreeExists: false, refExists: false }).io, { worktree: WT, branch: BRANCH, repo: REPO });
  assert.equal(noTree.state, "none", "no worktree and no branch on this host: nothing to lose");
  const ghost = workAtRisk(host({ worktreeExists: false, unpushed: 3 }).io, { worktree: WT, branch: BRANCH, repo: REPO });
  assert.deepEqual([ghost.state, ghost.unpushed], ["at-risk", 3], "no worktree but a local branch holding unpushed commits");
});

test("#2470 fileMove reads the newest changed file's mtime, skips a deleted one, and never lists an unbounded tree", () => {
  const fakeHost = host({ dirty: [{ file: "a.mjs", ago: 50 }, { file: "b.mjs", ago: 20 }] });
  assert.equal(fileMove(fakeHost.io, WT), ago(20));
  assert.equal(fileMove(host({}).io, WT), null, "a clean tree has no changed file");
  const deleted = { git: () => ({ status: 0, out: " D gone.mjs\0R  new.mjs\0old.mjs\0" }), exists: () => true, mtime: () => null };
  assert.equal(fileMove(deleted, WT), null, "a deleted file has no mtime, and a rename's old name is not read as a path");
});
