/**
 * Fixtures are disposable git repositories under the temp directory, never the live worktree tree: a prune that removes a dirty worktree is unrecoverable.
 * `classify` takes no branch name, since its parameter type has no branch field, so a name clause cannot come back without changing the signature.
 * The fake worktree line drives the unreadable branch, since deleting a real worktree would leave a fixture the teardown cannot clean.
 * Dropping an unreadable worktree from the count would make the examined count describe a smaller population.
 * Two empty hash readings must never compare equal, since equal empty readings would authorise a removal.
 * An ignore question that cannot be asked is `unknown`, never "not ignored": inconclusive says nobody could tell, and dirty claims a measurement that was never made.
 * A tree whose ignorable paths cannot be cleared stays DIRTY, since `--force` would delete whatever appeared between the status read and the removal.
 * The predicate tests stay in this file, since a new test file importing `agent-org/src` moves `agent-org-extraction.test.ts`'s count.
 */
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneWorktrees` call passes its own `claim`, and the tests of `claimRefusal` read the rows of the fake code host; proven by running this file with `gh` shimmed to exit 4.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { parseWorktreeList, isPrimaryWorktree, classify, mergeStatus, isContentMerged, isWorkingTreeClean } from "../prune-worktrees.ts";
import { forgetActivation } from "../plugins/active.ts";
import { withRemoved, pruneWorktrees, LONG_AFTER, unknownStatusFixture, buildFixtureRepo, REMOVABLE_TREE } from "./prune-worktrees/prune-worktrees-fixture.ts";

afterEach(() => forgetActivation());

test("parseWorktreeList reads path, branch, and detached state from real porcelain output", () => {
  const porcelain = "worktree /a/b\nHEAD abc123\nbranch refs/heads/agent/x\n\n"
    + "worktree /a/c\nHEAD def456\ndetached\n";
  assert.deepEqual(parseWorktreeList(porcelain), [
    { path: "/a/b", branch: "agent/x", detached: false },
    { path: "/a/c", branch: null, detached: true },
  ]);
});

test("#671/#696: `classify` CANNOT BE TOLD a branch name -- the strongest form the fix has", () => {
  const verdicts: [Parameters<typeof classify>[0], string][] = [
    [{ ...REMOVABLE_TREE }, "remove"],
    [{ ...REMOVABLE_TREE, merge: "not-merged" }, "dirty"],
    [{ ...REMOVABLE_TREE, workingTreeClean: false }, "dirty"],
    [{ ...REMOVABLE_TREE, merge: "unknown" }, "inconclusive"],
    [{ ...REMOVABLE_TREE, recentlyActive: true }, "active"],
    [{ ...REMOVABLE_TREE, merge: "not-merged", contentMerged: true }, "cherry-picked"],
  ];
  for (const [input, verdict] of verdicts) assert.equal(classify(input), verdict);
});

test("#671 LIVE: a merged, clean ROLE tree is removed -- against real branches, where the name still exists", () => {
  const { root, standing } = buildFixtureRepo();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.ok(report.removed.map((r) => r.path).includes(standing),
      "a merged, clean dispatcher/* worktree is as removable as an agent/* one -- #671");
    assert.equal(existsSync(standing), false);
  });
});

test("classify: merged and clean is REMOVE", () => {
  assert.equal(classify(REMOVABLE_TREE), "remove");
});

test("classify: merged, clean, but RECENTLY ACTIVE is its own state (#220) -- not removed, not called dirty", () => {
  assert.equal(classify({ ...REMOVABLE_TREE, recentlyActive: true }), "active");
});

test("classify: activity status UNKNOWN is inconclusive, even when merge and clean both read positively", () => {
  assert.equal(classify({ ...REMOVABLE_TREE, recentlyActive: "unknown" }), "inconclusive");
});

test("classify: merged but dirty working tree is DIRTY, not removed", () => {
  assert.equal(classify({ ...REMOVABLE_TREE, workingTreeClean: false }), "dirty");
});

test("classify: unmerged, not content-merged, even with a clean working tree, is DIRTY", () => {
  assert.equal(classify({ ...REMOVABLE_TREE, merge: "not-merged" }), "dirty");
});

test("#696: a detached worktree is classified on its STATE, not on having no branch name", () => {
  assert.equal(classify({ ...REMOVABLE_TREE }), "remove");
  assert.equal(classify({ ...REMOVABLE_TREE, workingTreeClean: false }), "dirty");
  assert.equal(classify({ ...REMOVABLE_TREE, merge: "not-merged" }), "dirty");
  assert.equal(classify({ ...REMOVABLE_TREE, merge: "unknown" }), "inconclusive");
  assert.equal(classify({ ...REMOVABLE_TREE, recentlyActive: true }), "active");
});

test("classify: unmerged but CONTENT-merged (cherry-picked) is its own state, not dirty and not removed", () => {
  assert.equal(classify({ ...REMOVABLE_TREE, merge: "not-merged", contentMerged: true }), "cherry-picked");
});

test("classify: merge status UNKNOWN is its own state -- never guessed as merged or not-merged", () => {
  assert.equal(classify({ ...REMOVABLE_TREE, merge: "unknown" }), "inconclusive");
});

test("classify: working tree UNKNOWN is its own state, even when merge status is clean", () => {
  assert.equal(classify({ ...REMOVABLE_TREE, workingTreeClean: "unknown" }), "inconclusive");
});

test("classify: inconclusive beats cherry-picked -- 'could not tell' must never be folded into a resolved state", () => {
  assert.equal(classify({ ...REMOVABLE_TREE, merge: "unknown", contentMerged: true }), "inconclusive");
});

test("isPrimaryWorktree tells a real primary (.git dir) from a real linked worktree (.git file)", () => {
  const { root, merged } = buildFixtureRepo();
  withRemoved([root], () => {
    assert.equal(isPrimaryWorktree(root), true);
    assert.equal(isPrimaryWorktree(merged), false);
  });
});

test("mergeStatus and isWorkingTreeClean read the three fixture shapes correctly", () => {
  const { root, merged, dirtyUncommitted, dirtyUnmerged } = buildFixtureRepo();
  withRemoved([root], () => {
    assert.equal(mergeStatus(root, "agent/merged-clean"), "merged");
    assert.equal(isWorkingTreeClean(merged), true);

    assert.equal(mergeStatus(root, "agent/dirty-uncommitted"), "merged");
    assert.equal(isWorkingTreeClean(dirtyUncommitted), false);

    assert.equal(mergeStatus(root, "agent/dirty-unmerged"), "not-merged");
    assert.equal(isWorkingTreeClean(dirtyUnmerged), true,
      "the FILES are clean -- the unmerged commit is what must be caught, independently of file state");
  });
});

test("isContentMerged: TRUE for a cherry-picked branch, FALSE for a genuinely unmerged one", () => {
  const { root } = buildFixtureRepo();
  withRemoved([root], () => {
    assert.equal(mergeStatus(root, "agent/cherry-picked"), "not-merged",
      "a cherry-pick must NOT read as a literal ancestor -- that is the whole reason this state exists");
    assert.equal(isContentMerged(root, "agent/cherry-picked"), true);

    assert.equal(isContentMerged(root, "agent/dirty-unmerged"), false,
      "a genuinely unmerged branch must not be mistaken for a cherry-picked one");
  });
});

test("mergeStatus: no origin/main to compare against is UNKNOWN, never guessed as merged or not-merged", () => {
  const { root } = unknownStatusFixture("a11y-prune-inconclusive-");
  withRemoved([root], () => {
    assert.equal(mergeStatus(root, "agent/unknown-status"), "unknown");
  });
});
