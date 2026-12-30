import { buildFixtureRepository, committedIn, LONG_AFTER, newRepository, pruneWorktrees, repositoryAt, unknownStatusFixture, withRemoved } from "./prune-worktrees-fixture.ts";

import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRunner } from "../../prune-worktrees/git-run-fixture.ts";
import { detachedMergeStatus, recentGitActivity } from "../../prune-worktrees/prune-worktrees-program.ts";

afterEach(() => forgetActivation());

test("pruneWorktrees removes every merged+clean tree INCLUDING the role one, names the rest, skips the primary", () => {
  const { root, merged, dirtyUncommitted, dirtyUnmerged, standing, cherryPicked } = buildFixtureRepository();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.removed.map((r) => r.path).toSorted(compareCodeUnits), [merged, standing].toSorted(compareCodeUnits));
    assert.deepEqual(report.dirty.map((d) => d.path).toSorted(compareCodeUnits), [dirtyUncommitted, dirtyUnmerged].toSorted(compareCodeUnits));
    assert.deepEqual(report.cherryPicked.map((c) => c.path), [cherryPicked]);
    assert.equal(report.skippedPrimary, root);

    assert.equal(existsSync(merged), false, "the clean, merged worktree must actually be gone from disk");
    assert.equal(existsSync(standing), false,
      "a merged, clean ROLE tree is as removable as an agent one -- #671");
    assert.equal(existsSync(dirtyUncommitted), true, "a dirty worktree must still exist afterwards");
    assert.equal(existsSync(dirtyUnmerged), true, "a dirty worktree must still exist afterwards");
    assert.equal(existsSync(cherryPicked), true, "a cherry-picked worktree must never be auto-removed");
    assert.equal(existsSync(root), true, "the primary must never be removed");
  });
});

test("#696 LIVE: a DETACHED, merged, clean worktree is removed -- and a detached UNMERGED one is not", () => {
  const { root, mergedSha, baseSha } = buildFixtureRepository();
  const repository = repositoryAt(root);
  const detachedMerged = repository.addTree("wt-detached-merged", { detached: true, at: baseSha });
  const detachedAhead = repository.addTree("wt-detached-ahead", { detached: true, at: mergedSha });
  committedIn(repository, detachedAhead, { file: "only-here.txt", content: "real work\n" });
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.ok(report.removed.map((r) => r.path).includes(detachedMerged),
      "detached and fully merged and clean: every input to REMOVE is present, and no name is needed");
    assert.ok(report.dirty.map((d) => d.path).includes(detachedAhead),
      "detached with a commit main lacks: refused, and now for the reason that is actually true");
    assert.equal(existsSync(detachedAhead), true);
  });
});

const answering = (status: number | undefined) => ({ run: fakeRunner({ fails: () => status }).run });

test("#696 detachedMergeStatus: merged, not-merged and unknown are three answers, not two", () => {
  assert.equal(detachedMergeStatus("/a-tree", answering(undefined)), "merged");
  assert.equal(detachedMergeStatus("/a-tree", answering(1)), "not-merged");
  assert.equal(detachedMergeStatus("/a-tree", answering(128)), "unknown",
    "a failed comparison is never the answer `not-merged`");
});

test("pruneWorktrees reports an UNKNOWN merge status as inconclusive, never as dirty or removed", () => {
  const { root, wt } = unknownStatusFixture();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { remove: () => { assert.fail("must never attempt to remove an inconclusive worktree"); } });
    assert.deepEqual(report.inconclusive.map((i) => i.path), [wt]);
    assert.deepEqual(report.removed, []);
    assert.deepEqual(report.dirty, []);
    assert.equal(existsSync(wt), true, "an inconclusive worktree must be left exactly as found");
  });
});

test("MUTATION: committing the uncommitted file turns a refused fixture into a removed one", () => {
  const { root, merged, dirtyUncommitted } = buildFixtureRepository();
  withRemoved([root], () => {
    const before = pruneWorktrees(root, { remove: () => {} });
    assert.ok(before.dirty.some((d) => d.path === dirtyUncommitted), "must start out refused");

    repositoryAt(root).setMain(repositoryAt(root).commit(dirtyUncommitted));

    const after = pruneWorktrees(root, { now: LONG_AFTER(), remove: (p) => rmSync(p, { recursive: true, force: true }) });
    assert.ok(after.removed.some((r) => r.path === dirtyUncommitted),
      "once genuinely clean and merged, the same fixture must now be removed -- proving the earlier "
      + "refusal was a real discrimination, not a fixture that could never be removed for some other reason");
    assert.equal(existsSync(dirtyUncommitted), false);
    void merged;
  });
});

test("MUTATION: fast-forwarding origin/main turns an unmerged-but-clean fixture into a removed one", () => {
  const { root, dirtyUnmerged } = buildFixtureRepository();
  withRemoved([root], () => {
    const before = pruneWorktrees(root, { remove: () => {} });
    assert.ok(before.dirty.some((d) => d.path === dirtyUnmerged), "must start out refused, unmerged");

    repositoryAt(root).setMain(repositoryAt(root).sha(dirtyUnmerged));

    const after = pruneWorktrees(root, { now: LONG_AFTER(), remove: (p) => rmSync(p, { recursive: true, force: true }) });
    assert.ok(after.removed.some((r) => r.path === dirtyUnmerged),
      "once origin/main actually includes the commit, the same fixture must now be removed");
    assert.equal(existsSync(dirtyUnmerged), false);
  });
});

test("recentGitActivity: true right after a git operation, false once `now` is past the window, unknown for a bad path", () => {
  const { root, merged } = buildFixtureRepository();
  const { git } = repositoryAt(root);
  withRemoved([root], () => {
    assert.equal(recentGitActivity(merged, { git }), true, "the fixture's own setup commit just touched the gitdir");
    assert.equal(recentGitActivity(merged, { git, now: LONG_AFTER() }), false,
      "the identical gitdir state, asked about from far enough in the future, is NOT recent");
    assert.equal(recentGitActivity(join(merged, "does-not-exist"), { git }), "unknown",
      "a path `git rev-parse --absolute-git-dir` cannot resolve is UNKNOWN, never guessed as false");
  });
});

test("after the fix, the SAME sequence removes it once the activity window has genuinely passed (acceptance step 2/3)", () => {
  const { root, merged, standing } = buildFixtureRepository();
  withRemoved([root], () => {
    repositoryAt(root).write(merged, "mid-switch.txt", "not yet committed\n");
    repositoryAt(root).stash(merged);

    const stillActive = pruneWorktrees(root, { now: Date.now() + 1000 });
    assert.deepEqual(stillActive.removed, [], "one second later is still inside the window");

    const laterOn = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(laterOn.removed.map((r) => r.path).toSorted(compareCodeUnits), [merged, standing].toSorted(compareCodeUnits),
      "a GENUINELY abandoned tree -- merged, clean, and no activity for the whole window -- must still be "
      + "pruned. A prune that stops pruning is worse than the defect it fixes (this file's own header). "
      + "`standing` is here because #671 removed the prefix clause: the role tree is abandoned too.");
    assert.equal(existsSync(merged), false);
  });
});

test("CONTROL: a totally empty repo (no linked worktrees) reports nothing to remove or name", () => {
  const { root } = newRepository();
  withRemoved([root], () => {
    const report = pruneWorktrees(root);
    assert.deepEqual(report.removed, []);
    assert.deepEqual(report.dirty, []);
    assert.equal(report.skippedPrimary, root);
  });
});

test("the primary is NEVER passed to remove(), even if (hypothetically) it looked mergeable", () => {
  const { root, merged, standing } = buildFixtureRepository();
  const removedPaths: string[] = [];
  withRemoved([root], () => {
    pruneWorktrees(root, { now: LONG_AFTER(), remove: (path) => {
      removedPaths.push(path);
      rmSync(path, { recursive: true, force: true });
    } });
    assert.ok(!removedPaths.includes(root), "the primary path must never reach the remove function");
    assert.deepEqual(removedPaths.toSorted(compareCodeUnits), [merged, standing].toSorted(compareCodeUnits));
  });
});

