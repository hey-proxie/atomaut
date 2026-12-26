/**
 * The prune against real git: a merged clean tree is removed, a dirty one stays, and the primary is told from a linked tree. The decisions themselves are unit tests.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneWorktrees` here is handed its own `claim`, so no `gh` is spawned.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isPrimaryWorktree, pruneWorktrees } from "../prune-worktrees-program.ts";
import { buildNamedTrees, QUIET } from "./prune-worktrees-e2e-fixture.ts";

const NOBODY_CLAIMS = () => ({ refused: false as const });

test("#671 LIVE: a merged, clean ROLE tree is removed -- against real branches, where the name still exists", () => {
  const { root, standing, merged, dirtyUncommitted } = buildNamedTrees();
  const report = pruneWorktrees(root, { now: QUIET(), claim: NOBODY_CLAIMS });
  assert.ok(report.removed.map((r) => r.path).includes(standing),
    "a merged, clean dispatcher/* worktree is as removable as an agent/* one -- #671");
  assert.equal(existsSync(standing), false);
  assert.equal(existsSync(merged), false, "the clean, merged worktree must actually be gone from disk");
  assert.deepEqual(report.dirty.map((r) => r.path), [dirtyUncommitted]);
  assert.equal(existsSync(join(dirtyUncommitted, "wip.txt")), true, "a dirty worktree must still exist afterwards");
});

test("isPrimaryWorktree tells a real primary (.git dir) from a real linked worktree (.git file)", () => {
  const { root, merged } = buildNamedTrees();
  assert.equal(isPrimaryWorktree(root), true);
  assert.equal(isPrimaryWorktree(merged), false);
});
