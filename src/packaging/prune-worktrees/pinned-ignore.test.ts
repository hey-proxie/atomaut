import { buildFixtureRepository, buildPinnedIgnoreFixture, LONG_AFTER, pruneWorktrees, repositoryAt, withRemoved } from "./prune-worktrees-fixture.ts";

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRunner } from "../../prune-worktrees/git-run-fixture.ts";
import { classify, cleanliness, cleanlinessIn, formatAppliedReport, ignoredByAuthority } from "../../prune-worktrees/prune-worktrees-program.ts";

afterEach(() => forgetActivation());

test("#2012: the PRIMARY's rules decide -- an ignorable-only tree is clean, and names what must be cleared", () => {
  const { root, pinned } = buildPinnedIgnoreFixture();
  withRemoved([root], () => {
    const read = cleanlinessIn(repositoryAt(root).git, pinned, root);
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
    const { git } = repositoryAt(root);
    const untracked = cleanlinessIn(git, genuine, root);
    assert.equal(untracked.clean, false, "`?? notes.txt` matches no rule in today's main: still DIRTY");
    assert.deepEqual(untracked.ignorable, [], "and nothing is offered up for deletion");
    assert.equal(ignoredByAuthority(root, "notes.txt", { run: fakeRunner({ fails: () => 1 }).run }), false,
      "check-ignore's exit 1 is a real answer -- `no rule matched` -- not a failure to ask");

    const mixed = cleanlinessIn(git, alsoModified, root);
    assert.equal(mixed.clean, false,
      "a MODIFIED TRACKED FILE refuses whatever else is in the tree -- the walk ends before the authority "
      + "is asked at all, so an ignorable path beside it can never launder it");
    assert.deepEqual(mixed.ignorable, []);
  });
});

test("#2012: an ignore question that could NOT be asked is `unknown`, never `clean` and never `dirty`", () => {
  const { root, pinned } = buildPinnedIgnoreFixture();
  withRemoved([root], () => {
    const cannotAsk = { run: fakeRunner({ fails: () => 128 }).run };
    assert.equal(ignoredByAuthority(join(root, "no-such-checkout"), "node_modules", cannotAsk), "unknown",
      "an authority that is not a repository cannot answer; 128 is not 1");
    assert.equal(ignoredByAuthority(root, ["..", "..", "..", "etc", "passwd"].join("/"), cannotAsk), "unknown",
      "and neither is a path outside it");
    const unaskable = cleanliness(pinned, {
      ignoreAuthority: root,
      run: fakeRunner({ prints: () => "?? node_modules\0", fails: (command) => (command.startsWith("check-ignore") ? 128 : undefined) }).run,
    });
    assert.equal(unaskable.clean, "unknown");
    assert.deepEqual(unaskable.ignorable, [], "and an unanswered question hands nothing to the deleter");
    assert.equal(classify({ merge: "merged", workingTreeClean: unaskable.clean, contentMerged: false, recentlyActive: false }),
      "inconclusive");
  });
});

test("#2012: a tree git already reads as clean clears NOTHING -- the ordinary path is untouched", () => {
  const { root, merged, standing } = buildFixtureRepository();
  withRemoved([root], () => {
    assert.deepEqual(cleanlinessIn(repositoryAt(root).git, merged, root), { clean: true, ignorable: [] },
      "nothing untracked at all, so the authority is never consulted");
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.removed.map((r) => r.cleared), [[], []],
      "both removals clear nothing");
    assert.deepEqual(report.removed.map((r) => r.path).toSorted(compareCodeUnits), [merged, standing].toSorted(compareCodeUnits));
    assert.doesNotMatch(formatAppliedReport(report), /cleared, ignored by the primary checkout/,
      "and the report says nothing about clearing, because nothing was cleared");
  });
});

test("#2012: a tree whose ignorable paths could NOT be cleared is DIRTY, never removed and never forced", () => {
  const { root, pinned, genuine, alsoModified } = buildPinnedIgnoreFixture();
  withRemoved([root], () => {
    repositoryAt(root).fail("cleanPaths", new Error("cannot clear"));
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.removed, [], "nothing is removed when the tree could not be made removable");
    assert.deepEqual(report.dirty.map((r) => r.path).toSorted(compareCodeUnits), [pinned, genuine, alsoModified].toSorted(compareCodeUnits),
      "and the pinned tree joins the two that carry real work -- exactly where it sat before this change");
    assert.equal(existsSync(pinned), true);
    assert.equal(existsSync(join(pinned, "node_modules")), true, "and its untracked path is still there");
  });
});
