/**
 * #220 against real git: a stash leaves a tree reading clean, and the activity window is what keeps it.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the prune here is handed its own `claim`, so no `gh` is spawned.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { workingTreeCleanOf, pruneWorktrees } from "../prune-worktrees-program.ts";
import { buildNamedTrees, git } from "./prune-worktrees-e2e-fixture.ts";

const compareText = (a: string, b: string): number => (a < b ? -1 : (a > b ? 1 : 0));

const NOBODY_CLAIMS = () => ({ refused: false as const });

test("REPRODUCE (#220, acceptance step 1): touch a file, stash -u, prune runs inside the window -- removed anyway before the fix, and this is the failing shape", () => {
  const { root, merged, standing } = buildNamedTrees();
  writeFileSync(join(merged, "mid-switch.txt"), "not yet committed\n");
  git(merged, "stash", "-u");
  assert.equal(workingTreeCleanOf(merged), true,
    "stashing is exactly what makes the tree read clean -- the premise of the whole incident");

  const report = pruneWorktrees(root, { claim: NOBODY_CLAIMS });
  assert.deepEqual(report.removed.map((r) => r.path), [],
    "must NOT be removed -- a session mid-stash is exactly the case #220 exists to catch");
  assert.deepEqual(report.active.map((r) => r.path).toSorted(compareText), [merged, standing].toSorted(compareText),
    "reported as ACTIVE, not silently dropped and not folded into DIRTY (there is no uncommitted work "
    + "git status can see) -- naming the real reason is the point of the fix");
  assert.equal(existsSync(merged), true, "the directory itself must still be there");
});
