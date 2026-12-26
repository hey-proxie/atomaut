/**
 * Fixtures are primaries held in memory, their worktrees folders under the temp directory, never the live worktree tree: a prune that removes a dirty worktree is unrecoverable.
 * `classify` takes no branch name, since its parameter type has no branch field, so a name clause cannot come back without changing the signature.
 * The fake worktree line drives the unreadable branch, since deleting a real worktree would leave a fixture the teardown cannot clean.
 * Dropping an unreadable worktree from the count would make the examined count describe a smaller population.
 * Two empty hash readings must never compare equal, since equal empty readings would authorise a removal.
 * An ignore question that cannot be asked is `unknown`, never "not ignored": inconclusive says nobody could tell, and dirty claims a measurement that was never made.
 * A tree whose ignorable paths cannot be cleared stays DIRTY, since `--force` would delete whatever appeared between the status read and the removal.
 * The predicate tests stay in this file, since a new test file importing `agent-org/src` moves `agent-org-extraction.test.ts`'s count.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- nothing here starts a program.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { parseWorktreeList, classify, mergeStatus, isContentMerged, workingTreeCleanOf } from "../../prune-worktrees-program.ts";
import { fakeRunner } from "../../prune-worktrees/git-run-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { withRemoved, repositoryAt, buildFixtureRepository, REMOVABLE_TREE } from "./prune-worktrees-fixture.ts";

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

/** git's answers about three shapes of branch and tree: `dirty-unmerged` and `cherry-picked` are not ancestors, and `dirty-uncommitted` has an untracked file. */
const threeShapes = () => fakeRunner({
  fails: (command) => (/^merge-base --is-ancestor agent\/(dirty-unmerged|cherry-picked) /.test(command) ? 1 : undefined),
}).run;

const statusOf = (printed: string) => ({ run: fakeRunner({ prints: () => printed }).run });

test("mergeStatus and isWorkingTreeClean read the three fixture shapes correctly", () => {
  const run = threeShapes();
  assert.equal(mergeStatus("/repo", "agent/merged-clean", { run }), "merged");
  assert.equal(workingTreeCleanOf("/repo/merged", statusOf("")), true);

  assert.equal(mergeStatus("/repo", "agent/dirty-uncommitted", { run }), "merged");
  assert.equal(workingTreeCleanOf("/repo/dirty-uncommitted", statusOf("?? wip.txt\0")), false);

  assert.equal(mergeStatus("/repo", "agent/dirty-unmerged", { run }), "not-merged");
  assert.equal(workingTreeCleanOf("/repo/dirty-unmerged", statusOf("")), true,
    "the FILES are clean -- the unmerged commit is what must be caught, independently of file state");
});

test("isContentMerged: TRUE for a cherry-picked branch, FALSE for a genuinely unmerged one", () => {
  const { root } = buildFixtureRepository();
  const { git } = repositoryAt(root);
  withRemoved([root], () => {
    assert.equal(git.branchMergeStatus("agent/cherry-picked"), "not-merged",
      "a cherry-pick must NOT read as a literal ancestor -- that is the whole reason this state exists");
    assert.equal(isContentMerged(git, "agent/cherry-picked"), true);

    assert.equal(isContentMerged(git, "agent/dirty-unmerged"), false,
      "a genuinely unmerged branch must not be mistaken for a cherry-picked one");
  });
});

test("mergeStatus: no origin/main to compare against is UNKNOWN, never guessed as merged or not-merged", () => {
  const run = fakeRunner({ fails: (command) => (command.startsWith("merge-base") ? 128 : undefined) }).run;
  assert.equal(mergeStatus("/repo", "agent/unknown-status", { run }), "unknown");
});
