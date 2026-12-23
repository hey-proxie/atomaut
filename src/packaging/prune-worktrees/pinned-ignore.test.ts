import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { classify, isWorkingTreeClean, cleanliness, ignoredByAuthority, formatAppliedReport } from "../../prune-worktrees.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { withRemoved, pruneWorktrees, git, LONG_AFTER, buildFixtureRepo, buildPinnedIgnoreFixture, statusError } from "./prune-worktrees-fixture.ts";

afterEach(() => forgetActivation());

test("#2012 REPRODUCE: the pinned tree's OWN `.gitignore` lacks the rule, and that is why it read dirty", () => {
  const { root, pinned } = buildPinnedIgnoreFixture();
  withRemoved([root], () => {
    assert.equal(git(pinned, "show", "HEAD:.gitignore"), "node_modules/\n",
      "the row's own check: `git show HEAD:.gitignore | grep -qx node_modules` FAILS in all 84");
    assert.equal(git(root, "show", "HEAD:.gitignore"), "node_modules\n", "while today's main has it");
    assert.equal(git(pinned, "status", "--porcelain"), "?? node_modules\n",
      "the exact string the first scheduled firing read in 84 worktrees");
    assert.equal(isWorkingTreeClean(pinned), false,
      "and with no ignore authority the answer is unchanged -- so nothing below can pass by the status "
      + "read having quietly changed");
  });
});

test("#2012: the PRIMARY's rules decide -- an ignorable-only tree is clean, and names what must be cleared", () => {
  const { root, pinned } = buildPinnedIgnoreFixture();
  withRemoved([root], () => {
    const read = cleanliness(pinned, { ignoreAuthority: root });
    assert.equal(read.clean, true, "today's main ignores `node_modules`, so it is not work");
    assert.deepEqual(read.ignorable, ["node_modules"],
      "and the path is carried out, because `git worktree remove` runs its own `git status` and would "
      + "otherwise refuse the very tree this run just decided to take");
    assert.equal(classify({ merge: "merged", workingTreeClean: read.clean, contentMerged: false, recentlyActive: false }),
      "remove", "REMOVE rather than DIRTY -- the row's Done-when, at the verdict itself");
  });
});

test("#2012 THE OTHER DIRECTION: an untracked file nothing ignores is still work, and a tracked edit still refuses", () => {
  const { root, genuine, alsoModified } = buildPinnedIgnoreFixture();
  withRemoved([root], () => {
    const untracked = cleanliness(genuine, { ignoreAuthority: root });
    assert.equal(untracked.clean, false, "`?? notes.txt` matches no rule in today's main: still DIRTY");
    assert.deepEqual(untracked.ignorable, [], "and nothing is offered up for deletion");
    assert.equal(ignoredByAuthority(root, "notes.txt"), false,
      "check-ignore's exit 1 is a real answer -- `no rule matched` -- not a failure to ask");

    const mixed = cleanliness(alsoModified, { ignoreAuthority: root });
    assert.equal(mixed.clean, false,
      "a MODIFIED TRACKED FILE refuses whatever else is in the tree -- the walk ends before the authority "
      + "is asked at all, so an ignorable path beside it can never launder it");
    assert.deepEqual(mixed.ignorable, []);
  });
});

test("#2012: an ignore question that could NOT be asked is `unknown`, never `clean` and never `dirty`", () => {
  const { root, pinned } = buildPinnedIgnoreFixture();
  withRemoved([root], () => {
    assert.equal(ignoredByAuthority(join(root, "no-such-checkout"), "node_modules"), "unknown",
      "an authority that is not a repository cannot answer; 128 is not 1");
    assert.equal(ignoredByAuthority(root, ["..", "..", "..", "etc", "passwd"].join("/")), "unknown",
      "and neither is a path outside it");
    const unaskable = cleanliness(pinned, {
      ignoreAuthority: root,
      run: (cmd: string, args: string[], opts?: { cwd?: string }) => {
        if (args[0] === "check-ignore") { throw statusError("cannot ask"); }
        return execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
      },
    });
    assert.equal(unaskable.clean, "unknown");
    assert.deepEqual(unaskable.ignorable, [], "and an unanswered question hands nothing to the deleter");
    assert.equal(classify({ merge: "merged", workingTreeClean: unaskable.clean, contentMerged: false, recentlyActive: false }),
      "inconclusive");
  });
});

test("#2012 END TO END: the prune removes the pinned tree, refuses the other two, and never follows the symlink", () => {
  const { root, pinned, genuine, alsoModified, linkTarget } = buildPinnedIgnoreFixture();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.removed.map((r) => r.path), [pinned],
      "REMOVED, not merely reclassified -- `git worktree remove` refuses `?? node_modules` on its own "
      + "reading, so a verdict the removal cannot act on would be no fix at all");
    assert.equal(existsSync(pinned), false, "and the directory is gone");
    assert.deepEqual(report.dirty.map((r) => r.path).sort(), [genuine, alsoModified].sort(),
      "the two that carry real work are still refused, by the same run");
    assert.equal(existsSync(genuine), true);
    assert.equal(existsSync(alsoModified), true);

    assert.equal(existsSync(join(linkTarget, "some-package", "index.js")), true,
      "`git clean` removes the LINK and not what it points at");

    assert.match(formatAppliedReport(report), /\[cleared, ignored by the primary checkout: node_modules\]/,
      "and the prune says what it deleted that git was not tracking -- these paths go by this tool's own "
      + "hand rather than with the worktree, and a delete nobody can see in the log is this file's subject");
  });
});

test("#2012: a tree git already reads as clean clears NOTHING -- the ordinary path is untouched", () => {
  const { root, merged, standing } = buildFixtureRepo();
  withRemoved([root], () => {
    assert.deepEqual(cleanliness(merged, { ignoreAuthority: root }), { clean: true, ignorable: [] },
      "nothing untracked at all, so the authority is never consulted");
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.removed.map((r) => r.cleared), [[], []],
      "both removals clear nothing");
    assert.deepEqual(report.removed.map((r) => r.path).sort(), [merged, standing].sort());
    assert.doesNotMatch(formatAppliedReport(report), /cleared, ignored by the primary checkout/,
      "and the report says nothing about clearing, because nothing was cleared");
  });
});

test("#2012: a tree whose ignorable paths could NOT be cleared is DIRTY, never removed and never forced", () => {
  const { root, pinned, genuine, alsoModified } = buildPinnedIgnoreFixture();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, {
      now: LONG_AFTER(),
      run: (cmd: string, args: string[], opts?: { cwd?: string }) => {
        if (args[0] === "clean") { throw statusError("cannot clear"); }
        return execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
      },
    });
    assert.deepEqual(report.removed, [], "nothing is removed when the tree could not be made removable");
    assert.deepEqual(report.dirty.map((r) => r.path).sort(), [pinned, genuine, alsoModified].sort(),
      "and the pinned tree joins the two that carry real work -- exactly where it sat before this change");
    assert.equal(existsSync(pinned), true);
    assert.equal(existsSync(join(pinned, "node_modules")), true, "and its untracked path is still there");
  });
});
