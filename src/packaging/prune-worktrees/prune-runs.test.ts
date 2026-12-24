import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { detachedMergeStatus, isWorkingTreeClean, recentGitActivity } from "../../prune-worktrees.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { withRemoved, pruneWorktrees, git, LONG_AFTER, unknownStatusFixture, initRepo, commitFile, buildFixtureRepo, runCli } from "./prune-worktrees-fixture.ts";

afterEach(() => forgetActivation());

test("pruneWorktrees removes every merged+clean tree INCLUDING the role one, names the rest, skips the primary", () => {
  const { root, merged, dirtyUncommitted, dirtyUnmerged, standing, cherryPicked } = buildFixtureRepo();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.removed.map((r) => r.path).sort(), [merged, standing].sort());
    assert.deepEqual(report.dirty.map((d) => d.path).sort(), [dirtyUncommitted, dirtyUnmerged].sort());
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
  const { root, mergedSha, baseSha } = buildFixtureRepo();
  const detachedMerged = join(root, "wt-detached-merged");
  git(root, "worktree", "add", "--quiet", "--detach", detachedMerged, baseSha);
  const detachedAhead = join(root, "wt-detached-ahead");
  git(root, "worktree", "add", "--quiet", "--detach", detachedAhead, mergedSha);
  writeFileSync(join(detachedAhead, "only-here.txt"), "real work\n");
  git(detachedAhead, "add", "only-here.txt");
  git(detachedAhead, "commit", "-q", "-m", "a commit origin/main does not have");
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.ok(report.removed.map((r) => r.path).includes(detachedMerged),
      "detached and fully merged and clean: every input to REMOVE is present, and no name is needed");
    assert.ok(report.dirty.map((d) => d.path).includes(detachedAhead),
      "detached with a commit main lacks: refused, and now for the reason that is actually true");
    assert.equal(existsSync(detachedAhead), true);
  });
});

test("#696 detachedMergeStatus: merged, not-merged and unknown are three answers, not two", () => {
  const { root, mergedSha, baseSha } = buildFixtureRepo();
  const wt = join(root, "wt-status-probe");
  git(root, "worktree", "add", "--quiet", "--detach", wt, baseSha);
  withRemoved([root], () => {
    assert.equal(detachedMergeStatus(wt), "merged");
    git(wt, "checkout", "-q", "--detach", mergedSha);
    writeFileSync(join(wt, "ahead.txt"), "x\n");
    git(wt, "add", "ahead.txt");
    git(wt, "commit", "-q", "-m", "ahead");
    assert.equal(detachedMergeStatus(wt), "not-merged");
    git(root, "update-ref", "-d", "refs/remotes/origin/main");
    assert.equal(detachedMergeStatus(wt), "unknown",
      "a failed comparison is never the answer `not-merged`");
  });
});

test("pruneWorktrees reports an UNKNOWN merge status as inconclusive, never as dirty or removed", () => {
  const { root, wt } = unknownStatusFixture("a11y-prune-inconclusive-e2e-");
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { remove: () => { assert.fail("must never attempt to remove an inconclusive worktree"); } });
    assert.deepEqual(report.inconclusive.map((i) => i.path), [wt]);
    assert.deepEqual(report.removed, []);
    assert.deepEqual(report.dirty, []);
    assert.equal(existsSync(wt), true, "an inconclusive worktree must be left exactly as found");
  });
});

test("MUTATION: committing the uncommitted file turns a refused fixture into a removed one", () => {
  const { root, merged, dirtyUncommitted } = buildFixtureRepo();
  withRemoved([root], () => {
    const before = pruneWorktrees(root, { remove: () => {} });
    assert.ok(before.dirty.some((d) => d.path === dirtyUncommitted), "must start out refused");

    git(dirtyUncommitted, "add", "wip.txt");
    git(dirtyUncommitted, "commit", "-q", "-m", "actually finished");
    git(root, "update-ref", "refs/remotes/origin/main", git(dirtyUncommitted, "rev-parse", "HEAD").trim());

    const after = pruneWorktrees(root, { now: LONG_AFTER(), remove: (p) => rmSync(p, { recursive: true, force: true }) });
    assert.ok(after.removed.some((r) => r.path === dirtyUncommitted),
      "once genuinely clean and merged, the same fixture must now be removed -- proving the earlier "
      + "refusal was a real discrimination, not a fixture that could never be removed for some other reason");
    assert.equal(existsSync(dirtyUncommitted), false);
    void merged;
  });
});

test("MUTATION: fast-forwarding origin/main turns an unmerged-but-clean fixture into a removed one", () => {
  const { root, dirtyUnmerged } = buildFixtureRepo();
  withRemoved([root], () => {
    const before = pruneWorktrees(root, { remove: () => {} });
    assert.ok(before.dirty.some((d) => d.path === dirtyUnmerged), "must start out refused, unmerged");

    git(root, "update-ref", "refs/remotes/origin/main", git(dirtyUnmerged, "rev-parse", "HEAD").trim());

    const after = pruneWorktrees(root, { now: LONG_AFTER(), remove: (p) => rmSync(p, { recursive: true, force: true }) });
    assert.ok(after.removed.some((r) => r.path === dirtyUnmerged),
      "once origin/main actually includes the commit, the same fixture must now be removed");
    assert.equal(existsSync(dirtyUnmerged), false);
  });
});

test("recentGitActivity: true right after a git operation, false once `now` is past the window, unknown for a bad path", () => {
  const { root, merged } = buildFixtureRepo();
  withRemoved([root], () => {
    assert.equal(recentGitActivity(merged), true, "the fixture's own setup commit just touched the gitdir");
    assert.equal(recentGitActivity(merged, { now: LONG_AFTER() }), false,
      "the identical gitdir state, asked about from far enough in the future, is NOT recent");
    assert.equal(recentGitActivity(join(merged, "does-not-exist")), "unknown",
      "a path `git rev-parse --absolute-git-dir` cannot resolve is UNKNOWN, never guessed as false");
  });
});

test("REPRODUCE (#220, acceptance step 1): touch a file, stash -u, prune runs inside the window -- removed anyway before the fix, and this is the failing shape", () => {
  const { root, merged, standing } = buildFixtureRepo();
  withRemoved([root], () => {
    writeFileSync(join(merged, "mid-switch.txt"), "not yet committed\n");
    git(merged, "stash", "-u");
    assert.equal(isWorkingTreeClean(merged), true,
      "stashing is exactly what makes the tree read clean -- the premise of the whole incident");

    const report = pruneWorktrees(root);
    assert.deepEqual(report.removed.map((r) => r.path), [],
      "must NOT be removed -- a session mid-stash is exactly the case #220 exists to catch");
    assert.deepEqual(report.active.map((r) => r.path).sort(), [merged, standing].sort(),
      "reported as ACTIVE, not silently dropped and not folded into DIRTY (there is no uncommitted work "
      + "git status can see) -- naming the real reason is the point of the fix");
    assert.equal(existsSync(merged), true, "the directory itself must still be there");

    git(merged, "stash", "pop");
  });
});

test("after the fix, the SAME sequence removes it once the activity window has genuinely passed (acceptance step 2/3)", () => {
  const { root, merged, standing } = buildFixtureRepo();
  withRemoved([root], () => {
    writeFileSync(join(merged, "mid-switch.txt"), "not yet committed\n");
    git(merged, "stash", "-u");

    const stillActive = pruneWorktrees(root, { now: Date.now() + 1000 });
    assert.deepEqual(stillActive.removed, [], "one second later is still inside the window");

    const laterOn = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(laterOn.removed.map((r) => r.path).sort(), [merged, standing].sort(),
      "a GENUINELY abandoned tree -- merged, clean, and no activity for the whole window -- must still be "
      + "pruned. A prune that stops pruning is worse than the defect it fixes (this file's own header). "
      + "`standing` is here because #671 removed the prefix clause: the role tree is abandoned too.");
    assert.equal(existsSync(merged), false);
  });
});

test("CONTROL: a totally empty repo (no linked worktrees) reports nothing to remove or name", () => {
  const root = initRepo("a11y-prune-empty-");
  commitFile(root, { file: "x.txt", content: "x\n", message: "x" });
  withRemoved([root], () => {
    const report = pruneWorktrees(root);
    assert.deepEqual(report.removed, []);
    assert.deepEqual(report.dirty, []);
    assert.equal(report.skippedPrimary, root);
  });
});

test("the primary is NEVER passed to remove(), even if (hypothetically) it looked mergeable", () => {
  const { root, merged, standing } = buildFixtureRepo();
  const removedPaths: string[] = [];
  withRemoved([root], () => {
    pruneWorktrees(root, { now: LONG_AFTER(), remove: (path) => {
      removedPaths.push(path);
      rmSync(path, { recursive: true, force: true });
    } });
    assert.ok(!removedPaths.includes(root), "the primary path must never reach the remove function");
    assert.deepEqual(removedPaths.sort(), [merged, standing].sort());
  });
});

test("#669: `--dry-run` is REFUSED BY NAME with a nonzero exit, and the message says what it does take", () => {
  const { root } = buildFixtureRepo();
  withRemoved([root], () => {
    const { status, stderr } = runCli(root, "--dry-run");
    assert.notEqual(status, 0, "a refused flag must exit nonzero -- an ignored flag runs the default");
    assert.match(stderr, /unknown flag --dry-run/);
    assert.match(stderr, /--apply/, "the refusal must name the flag that does exist, not just reject");
  });
});

test("#669 THE WHOLE POINT: the bare command REPORTS and every worktree is still on disk afterwards", () => {
  const { root, merged, dirtyUncommitted, standing } = buildFixtureRepo();
  withRemoved([root], () => {
    const { status, stdout } = runCli(root);
    assert.equal(status, 0);
    assert.match(stdout, /^WOULD REMOVE /, "the default must say WOULD REMOVE, never `removed`");
    assert.match(stdout, /pass --apply to remove them/);
    for (const path of [merged, dirtyUncommitted, standing]) {
      assert.ok(existsSync(path), `the default removed ${path} -- it must remove NOTHING`);
    }
  });
});

test("#669 MUTATION DIRECTION: `--apply` reaches dryRun -- the heading is `removed`, the word the listing may never print", () => {
  const { root } = buildFixtureRepo();
  withRemoved([root], () => {
    const { status, stdout } = runCli(root, "--apply");
    assert.equal(status, 0);
    assert.match(stdout, /^removed \d+ worktree\(s\):/,
      "with --apply the heading must be `removed`; if it still says WOULD REMOVE the flag never reached dryRun");
    assert.ok(!stdout.includes("WOULD REMOVE"), "a mutating run must never print the listing's wording");
  });
});
