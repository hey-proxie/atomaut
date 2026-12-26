/**
 * #2012 against real git: a tree's own `.gitignore` is pinned at its commit, the primary's rules decide, and `git clean` removes a symlink, never its target.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the prune here is handed its own `claim`, so no `gh` is spawned.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { formatAppliedReport, workingTreeCleanOf, pruneWorktrees } from "../prune-worktrees-program.ts";
import { buildPinnedIgnore, git, QUIET } from "./prune-worktrees-e2e-fixture.ts";

const compareText = (a: string, b: string): number => (a < b ? -1 : (a > b ? 1 : 0));

test("#2012 REPRODUCE: the pinned tree's OWN `.gitignore` lacks the rule, and that is why it read dirty", () => {
  const { root, pinned } = buildPinnedIgnore();
  assert.equal(git(pinned, "show", "HEAD:.gitignore"), "node_modules/\n",
    "the row's own check: `git show HEAD:.gitignore | grep -qx node_modules` FAILS in all 84");
  assert.equal(git(root, "show", "HEAD:.gitignore"), "node_modules\n", "while today's main has it");
  assert.equal(git(pinned, "status", "--porcelain"), "?? node_modules\n",
    "the exact string the first scheduled firing read in 84 worktrees");
  assert.equal(workingTreeCleanOf(pinned), false,
    "and with no ignore authority the answer is unchanged -- so nothing below can pass by the status "
    + "read having quietly changed");
});

test("#2012 END TO END: the prune removes the pinned tree, refuses the other two, and never follows the symlink", () => {
  const { root, pinned, genuine, alsoModified, linkTarget } = buildPinnedIgnore();
  const report = pruneWorktrees(root, { now: QUIET(), claim: () => ({ refused: false }) });
  assert.deepEqual(report.removed.map((r) => r.path), [pinned],
    "REMOVED, not merely reclassified -- `git worktree remove` refuses `?? node_modules` on its own "
    + "reading, so a verdict the removal cannot act on would be no fix at all");
  assert.equal(existsSync(pinned), false, "and the directory is gone");
  assert.deepEqual(report.dirty.map((r) => r.path).toSorted(compareText), [genuine, alsoModified].toSorted(compareText),
    "the two that carry real work are still refused, by the same run");
  assert.equal(existsSync(genuine), true);
  assert.equal(existsSync(alsoModified), true);

  assert.equal(existsSync(join(linkTarget, "some-package", "index.js")), true,
    "`git clean` removes the LINK and not what it points at");

  assert.match(formatAppliedReport(report), /\[cleared, ignored by the primary checkout: node_modules\]/,
    "and the prune says what it deleted that git was not tracking -- these paths go by this tool's own "
    + "hand rather than with the worktree, and a delete nobody can see in the log is this file's subject");
});
