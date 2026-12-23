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
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, realpathSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  parseWorktreeList, isPrimaryWorktree, classify, detachedMergeStatus, mergeStatus, isContentMerged,
  isWorkingTreeClean, pruneWorktrees as pruneWorktreesWithClaims, recentGitActivity, ACTIVITY_WINDOW_MS,
  cleanliness, ignoredByAuthority,
  strandedWork, formatStranded, trackedChanges, unverifiedRecords, formatAppliedReport,
  heldByOwner, deliveredOwnCommit, mainLineCommits, hasOwnBranch,
} from "../prune-worktrees.ts";
import { stampWorktree } from "../worktree-owner.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import {
  claimRefusal, nestedWorktrees, recordRemoval, removalLogPath, REMOVAL_LOG_ENV, rowCandidates, rowsClosed, worktreeBranch,
} from "../worktree-removal.ts";
import { tmpDir, tmpDirForFile } from "../lib/tmp-fixture.ts";
import { testEach } from "../lib/test-each.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { homeProjectDeclaration } from "../project-config.ts";

afterEach(() => forgetActivation());

process.env[REMOVAL_LOG_ENV] = join(tmpDirForFile("prune-removal-log-"), "worktree-removals");
const NOBODY_CLAIMS: () => { refused: false } = () => ({ refused: false });
/**
 * Every removal writes a removal-log line and reads the row's claim, which a fixture must not do to the real host: a branch named like a real one would read its real row over `gh`, and removals would land in the real log. Tests about either pass their own `claim` and `record`.
 *
 * @param root the fixture repository to prune
 * @param deps the seams passed on, such as `now`; `claim` defaults to `NOBODY_CLAIMS`
 */
const pruneWorktrees = (root: string, deps: NonNullable<Parameters<typeof pruneWorktreesWithClaims>[1]> = {}) =>
  pruneWorktreesWithClaims(root, { claim: NOBODY_CLAIMS, ...deps });

const PRUNE_CLI = new URL("../prune-worktrees.ts", import.meta.url).pathname;

/**
 * GIT_* is scrubbed on every spawn, including this helper: if `GIT_DIR` were set (a hook exports it), an unscrubbed call would redirect onto whatever `GIT_DIR` names instead of the fixture.
 *
 * @param cwd the directory git runs in
 * @param args the git arguments
 */
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: sandboxGitEnv(), encoding: "utf8" });

/**
 * Fixtures are built moments before their assertions run, so their gitdir mtimes read as now. LONG_AFTER stands in for a tree nobody has touched since it finished.
 */
const LONG_AFTER = () => Date.now() + ACTIVITY_WINDOW_MS + 60_000;

const headOf = (dir: string): string => git(dir, "rev-parse", "HEAD").trim();

/**
 * A primary with one commit and NO `origin/main`, and a linked worktree `wt-unknown` cut at that commit.
 * `merge-base --is-ancestor` cannot ask its question without `origin/main`, which is how a missing or renamed remote-tracking ref looks in practice, not a contrived error.
 *
 * @param prefix the prefix of the temporary directory the primary is made in
 */
function unknownStatusFixture(prefix: string): { root: string, wt: string } {
  const root = initRepo(prefix);
  commitFile(root, { file: "base.txt", content: "base\n", message: "base" });
  const baseSha = headOf(root);
  const wt = join(root, "wt-unknown");
  git(root, "worktree", "add", "--quiet", "-b", "agent/unknown-status", wt, baseSha);
  return { root, wt };
}

/**
 * A disposable repository on `main` with a committer set. Its root is REALPATH'd: on macOS `/var` is a symlink, and `git worktree list` reports resolved paths. An unresolved root would fail every path comparison on the string, not the logic.
 *
 * @param prefix the prefix of the temporary directory's name
 */
function initRepo(prefix: string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  git(root, "init", "--quiet", "-b", "main");
  git(root, "config", "user.email", "t@example.invalid");
  git(root, "config", "user.name", "Fixture");
  return root;
}

/**
 * Writes `file` in `dir` with `content`, and commits it with `message`.
 *
 * @param dir the repository or worktree to commit in
 * @param spec the file to write, its content, and the commit message
 * @param spec.file the path of the file, relative to `dir`
 * @param spec.content the text written to the file
 * @param spec.message the commit message
 */
function commitFile(dir: string, spec: { file: string, content: string, message: string }): void {
  writeFileSync(join(dir, spec.file), spec.content);
  git(dir, "add", spec.file);
  git(dir, "commit", "-q", "-m", spec.message);
}

/**
 * `refs/remotes/origin/main` is set directly, with no real remote, so "merged" is a fact this fixture controls, not something inferred from a network round-trip.
 * The checked-out `main` of the primary must advance too, or a later cherry-pick lands on the stale base and forks origin/main away from it.
 * The cherry-picked commit needs a different parent from its source commit, since cherry-picking onto the identical parent reuses the same timestamps and gives the same SHA, which is a fast-forward and not a cherry-pick.
 */
function buildFixtureRepo() {
  const root = initRepo("a11y-prune-fixture-");
  commitFile(root, { file: "base.txt", content: "base\n", message: "base" });
  const baseSha = headOf(root);
  git(root, "update-ref", "refs/remotes/origin/main", baseSha);

  const merged = join(root, "wt-merged-clean");
  const mergedSha = committedWorktree(root, { dir: merged, branch: "agent/merged-clean", base: baseSha, file: "change.txt", content: "done\n", message: "finished work" });
  git(root, "update-ref", "refs/remotes/origin/main", mergedSha);
  git(root, "reset", "--hard", "--quiet", mergedSha);

  const dirtyUncommitted = join(root, "wt-dirty-uncommitted");
  git(root, "worktree", "add", "--quiet", "-b", "agent/dirty-uncommitted", dirtyUncommitted, mergedSha);
  writeFileSync(join(dirtyUncommitted, "wip.txt"), "not committed\n");

  const dirtyUnmerged = join(root, "wt-dirty-unmerged");
  committedWorktree(root, { dir: dirtyUnmerged, branch: "agent/dirty-unmerged", base: mergedSha, file: "unpushed.txt", content: "real work\n", message: "not yet merged" });

  const standing = join(root, "wt-standing");
  git(root, "worktree", "add", "--quiet", "-b", "dispatcher/merge", standing, mergedSha);

  const cherryPicked = join(root, "wt-cherry-picked");
  const cherrySourceSha = committedWorktree(root, { dir: cherryPicked, branch: "agent/cherry-picked", base: mergedSha, file: "cherry.txt", content: "picked content\n", message: "the change that gets cherry-picked" });

  commitFile(root, { file: "unrelated.txt", content: "unrelated upstream work\n", message: "unrelated upstream commit, so the cherry-pick below has a different parent" });
  git(root, "cherry-pick", "--quiet", cherrySourceSha);
  const cherryLandedSha = headOf(root);
  assert.notEqual(cherryLandedSha, cherrySourceSha,
    "the fixture itself is broken if the cherry-pick reused the source SHA -- it must be a real, "
    + "different commit with equivalent content, or this fixture proves nothing");
  git(root, "update-ref", "refs/remotes/origin/main", cherryLandedSha);

  return { root, merged, dirtyUncommitted, dirtyUnmerged, standing, cherryPicked, baseSha, mergedSha };
}

/**
 * Adds a linked worktree of `root` at `spec.dir` on a new `spec.branch` from `spec.base`, commits one file in it, and returns that commit's SHA.
 *
 * @param root the primary the worktree is added to
 * @param spec the worktree's directory, branch, base commit, and the one file committed in it
 * @param spec.dir the directory the worktree is added at
 * @param spec.branch the new branch checked out in it
 * @param spec.base the commit the branch is cut from
 * @param spec.file the path of the file committed in it
 * @param spec.content the text written to that file
 * @param spec.message the commit message
 */
function committedWorktree(root: string, spec: { dir: string, branch: string, base: string, file: string, content: string, message: string }): string {
  git(root, "worktree", "add", "--quiet", "-b", spec.branch, spec.dir, spec.base);
  commitFile(spec.dir, spec);
  return headOf(spec.dir);
}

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
  try {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.ok(report.removed.map((r) => r.path).includes(standing),
      "a merged, clean dispatcher/* worktree is as removable as an agent/* one -- #671");
    assert.equal(existsSync(standing), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const REMOVABLE_TREE = {
  merge: "merged" as const, workingTreeClean: true, contentMerged: false,
  recentlyActive: false as boolean | "unknown",
};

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
  try {
    assert.equal(isPrimaryWorktree(root), true);
    assert.equal(isPrimaryWorktree(merged), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("mergeStatus and isWorkingTreeClean read the three fixture shapes correctly", () => {
  const { root, merged, dirtyUncommitted, dirtyUnmerged } = buildFixtureRepo();
  try {
    assert.equal(mergeStatus(root, "agent/merged-clean"), "merged");
    assert.equal(isWorkingTreeClean(merged), true);

    assert.equal(mergeStatus(root, "agent/dirty-uncommitted"), "merged");
    assert.equal(isWorkingTreeClean(dirtyUncommitted), false);

    assert.equal(mergeStatus(root, "agent/dirty-unmerged"), "not-merged");
    assert.equal(isWorkingTreeClean(dirtyUnmerged), true,
      "the FILES are clean -- the unmerged commit is what must be caught, independently of file state");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("isContentMerged: TRUE for a cherry-picked branch, FALSE for a genuinely unmerged one", () => {
  const { root } = buildFixtureRepo();
  try {
    assert.equal(mergeStatus(root, "agent/cherry-picked"), "not-merged",
      "a cherry-pick must NOT read as a literal ancestor -- that is the whole reason this state exists");
    assert.equal(isContentMerged(root, "agent/cherry-picked"), true);

    assert.equal(isContentMerged(root, "agent/dirty-unmerged"), false,
      "a genuinely unmerged branch must not be mistaken for a cherry-picked one");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("mergeStatus: no origin/main to compare against is UNKNOWN, never guessed as merged or not-merged", () => {
  const { root } = unknownStatusFixture("a11y-prune-inconclusive-");
  try {
    assert.equal(mergeStatus(root, "agent/unknown-status"), "unknown");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("pruneWorktrees removes every merged+clean tree INCLUDING the role one, names the rest, skips the primary", () => {
  const { root, merged, dirtyUncommitted, dirtyUnmerged, standing, cherryPicked } = buildFixtureRepo();
  try {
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
  } finally { rmSync(root, { recursive: true, force: true }); }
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
  try {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.ok(report.removed.map((r) => r.path).includes(detachedMerged),
      "detached and fully merged and clean: every input to REMOVE is present, and no name is needed");
    assert.ok(report.dirty.map((d) => d.path).includes(detachedAhead),
      "detached with a commit main lacks: refused, and now for the reason that is actually true");
    assert.equal(existsSync(detachedAhead), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#696 detachedMergeStatus: merged, not-merged and unknown are three answers, not two", () => {
  const { root, mergedSha, baseSha } = buildFixtureRepo();
  const wt = join(root, "wt-status-probe");
  git(root, "worktree", "add", "--quiet", "--detach", wt, baseSha);
  try {
    assert.equal(detachedMergeStatus(wt), "merged");
    git(wt, "checkout", "-q", "--detach", mergedSha);
    writeFileSync(join(wt, "ahead.txt"), "x\n");
    git(wt, "add", "ahead.txt");
    git(wt, "commit", "-q", "-m", "ahead");
    assert.equal(detachedMergeStatus(wt), "not-merged");
    git(root, "update-ref", "-d", "refs/remotes/origin/main");
    assert.equal(detachedMergeStatus(wt), "unknown",
      "a failed comparison is never the answer `not-merged`");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("pruneWorktrees reports an UNKNOWN merge status as inconclusive, never as dirty or removed", () => {
  const { root, wt } = unknownStatusFixture("a11y-prune-inconclusive-e2e-");
  try {
    const report = pruneWorktrees(root, { remove: () => { assert.fail("must never attempt to remove an inconclusive worktree"); } });
    assert.deepEqual(report.inconclusive.map((i) => i.path), [wt]);
    assert.deepEqual(report.removed, []);
    assert.deepEqual(report.dirty, []);
    assert.equal(existsSync(wt), true, "an inconclusive worktree must be left exactly as found");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("MUTATION: committing the uncommitted file turns a refused fixture into a removed one", () => {
  const { root, merged, dirtyUncommitted } = buildFixtureRepo();
  try {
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
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("MUTATION: fast-forwarding origin/main turns an unmerged-but-clean fixture into a removed one", () => {
  const { root, dirtyUnmerged } = buildFixtureRepo();
  try {
    const before = pruneWorktrees(root, { remove: () => {} });
    assert.ok(before.dirty.some((d) => d.path === dirtyUnmerged), "must start out refused, unmerged");

    git(root, "update-ref", "refs/remotes/origin/main", git(dirtyUnmerged, "rev-parse", "HEAD").trim());

    const after = pruneWorktrees(root, { now: LONG_AFTER(), remove: (p) => rmSync(p, { recursive: true, force: true }) });
    assert.ok(after.removed.some((r) => r.path === dirtyUnmerged),
      "once origin/main actually includes the commit, the same fixture must now be removed");
    assert.equal(existsSync(dirtyUnmerged), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("recentGitActivity: true right after a git operation, false once `now` is past the window, unknown for a bad path", () => {
  const { root, merged } = buildFixtureRepo();
  try {
    assert.equal(recentGitActivity(merged), true, "the fixture's own setup commit just touched the gitdir");
    assert.equal(recentGitActivity(merged, { now: LONG_AFTER() }), false,
      "the identical gitdir state, asked about from far enough in the future, is NOT recent");
    assert.equal(recentGitActivity(join(merged, "does-not-exist")), "unknown",
      "a path `git rev-parse --absolute-git-dir` cannot resolve is UNKNOWN, never guessed as false");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("REPRODUCE (#220, acceptance step 1): touch a file, stash -u, prune runs inside the window -- removed anyway before the fix, and this is the failing shape", () => {
  const { root, merged, standing } = buildFixtureRepo();
  try {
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
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("after the fix, the SAME sequence removes it once the activity window has genuinely passed (acceptance step 2/3)", () => {
  const { root, merged, standing } = buildFixtureRepo();
  try {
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
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("CONTROL: a totally empty repo (no linked worktrees) reports nothing to remove or name", () => {
  const root = initRepo("a11y-prune-empty-");
  commitFile(root, { file: "x.txt", content: "x\n", message: "x" });
  try {
    const report = pruneWorktrees(root);
    assert.deepEqual(report.removed, []);
    assert.deepEqual(report.dirty, []);
    assert.equal(report.skippedPrimary, root);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the primary is NEVER passed to remove(), even if (hypothetically) it looked mergeable", () => {
  const { root, merged, standing } = buildFixtureRepo();
  const removedPaths: string[] = [];
  try {
    pruneWorktrees(root, { now: LONG_AFTER(), remove: (p) => { removedPaths.push(p); rmSync(p, { recursive: true, force: true }); } });
    assert.ok(!removedPaths.includes(root), "the primary path must never reach the remove function");
    assert.deepEqual(removedPaths.sort(), [merged, standing].sort());
  } finally { rmSync(root, { recursive: true, force: true }); }
});

/**
 * `dryRun` is computed in `main()` from `process.argv`, so a mutation there passes every test that calls the export and removes worktrees on an unattended run. A refused flag is therefore run through the CLI, since an acceptance command's verdict is its exit code and a nonzero correct answer cannot be one. The CLI takes no `now` and rewrites the index itself, so a fixture built moments ago reads ACTIVE through it.
 *
 * @param repoRoot the repository the CLI is pointed at
 * @param args the command-line flags, such as `--apply`
 */
const runCli = (repoRoot: string, ...args: string[]) => {
  try {
    const stdout = execFileSync(process.execPath, [PRUNE_CLI, repoRoot, ...args],
      { env: sandboxGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    const failure = err as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? -1, stdout: failure.stdout ?? "", stderr: failure.stderr ?? "" };
  }
};

test("#669: `--dry-run` is REFUSED BY NAME with a nonzero exit, and the message says what it does take", () => {
  const { root } = buildFixtureRepo();
  try {
    const { status, stderr } = runCli(root, "--dry-run");
    assert.notEqual(status, 0, "a refused flag must exit nonzero -- an ignored flag runs the default");
    assert.match(stderr, /unknown flag --dry-run/);
    assert.match(stderr, /--apply/, "the refusal must name the flag that does exist, not just reject");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#669 THE WHOLE POINT: the bare command REPORTS and every worktree is still on disk afterwards", () => {
  const { root, merged, dirtyUncommitted, standing } = buildFixtureRepo();
  try {
    const { status, stdout } = runCli(root);
    assert.equal(status, 0);
    assert.match(stdout, /^WOULD REMOVE /, "the default must say WOULD REMOVE, never `removed`");
    assert.match(stdout, /pass --apply to remove them/);
    for (const path of [merged, dirtyUncommitted, standing]) {
      assert.ok(existsSync(path), `the default removed ${path} -- it must remove NOTHING`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#669 MUTATION DIRECTION: `--apply` reaches dryRun -- the heading is `removed`, the word the listing may never print", () => {
  const { root } = buildFixtureRepo();
  try {
    const { status, stdout } = runCli(root, "--apply");
    assert.equal(status, 0);
    assert.match(stdout, /^removed \d+ worktree\(s\):/,
      "with --apply the heading must be `removed`; if it still says WOULD REMOVE the flag never reached dryRun");
    assert.ok(!stdout.includes("WOULD REMOVE"), "a mutating run must never print the listing's wording");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function buildStrandedFixture() {
  const root = primaryAtOrigin("a11y-stranded-", { file: "base.txt", content: "base\n", message: "base" });

  const live = join(root, "wt-live");
  git(root, "worktree", "add", "--quiet", "-b", "agent/live", live, "main");
  writeFileSync(join(live, "base.txt"), "base\nan uncommitted line\n");

  const retired = join(root, "wt-retired");
  git(root, "worktree", "add", "--quiet", "-b", "dispatcher/retired", retired, "main");
  commitFile(retired, { file: "landed.txt", content: "committed\n", message: "a commit origin/main does not have" });
  writeFileSync(join(retired, "base.txt"), "base\nand an uncommitted one\n");

  const noise = join(root, "wt-noise");
  git(root, "worktree", "add", "--quiet", "-b", "agent/noise", noise, "main");
  writeFileSync(join(noise, ".metadata_never_index"), "");
  return root;
}

/**
 * A primary whose one commit, `file` with `content`, is `origin/main`. Returns its root.
 *
 * @param prefix the prefix of the temporary directory the primary is made in
 * @param spec the file and content of the one commit, and its message
 * @param spec.file the path of the file committed
 * @param spec.content the text written to that file
 * @param spec.message the commit message
 */
function primaryAtOrigin(prefix: string, spec: { file: string, content: string, message: string }): string {
  const root = initRepo(prefix);
  commitFile(root, spec);
  git(root, "update-ref", "refs/remotes/origin/main", headOf(root));
  return root;
}

test("#933: the report names worktrees with MODIFIED TRACKED files and no others", () => {
  const root = buildStrandedFixture();
  try {
    const { examined, stranded } = strandedWork(root);
    assert.equal(examined, 3,
      `expected the three linked worktrees and NOT the primary, examined ${examined}`);
    const named = stranded.map((w) => w.branch).sort();
    assert.deepEqual(named, ["agent/live", "dispatcher/retired"],
      "the untracked-only worktree must NOT appear — it is the 31-of-58 noise this report exists to drop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#933 MUTATION TARGET: dropping the tracked-file filter floods the noise back in", () => {
  const root = buildStrandedFixture();
  try {
    const tracked = strandedWork(root).stranded.map((w) => w.branch).sort();
    const anyUncommitted = ["agent/live", "agent/noise", "dispatcher/retired"];
    assert.deepEqual(tracked, ["agent/live", "dispatcher/retired"]);
    assert.notDeepEqual(tracked, anyUncommitted,
      "if these ever match, the predicate is counting untracked files and the narrowing is gone");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#933: each entry carries the branch, the line counts, the commits ahead, and the retired mark", () => {
  const root = buildStrandedFixture();
  try {
    const byBranch = new Map(strandedWork(root).stranded.map((w) => [w.branch, w]));

    const live = byBranch.get("agent/live");
    assert.ok(live);
    assert.equal(live.files, 1);
    assert.equal(live.insertions, 1, "the line counts, so a reader can tell 1 line from 45");
    assert.equal(live.commitsAhead, 0,
      "a branch at main's tip: the uncommitted change is ALL the work there is");
    assert.equal(live.retiredSession, false, "`agent/` is the live prefix and must not be marked");

    const retired = byBranch.get("dispatcher/retired");
    assert.ok(retired);
    assert.equal(retired.commitsAhead, 1,
      "COMMITS AHEAD, not merely `merged` — a branch cut from main minutes ago reads `merged` identically "
      + "to one whose commits landed a week ago, and calling the first a leftover tells a reader to "
      + "discard a live working directory. The count separates them and the boolean cannot");
    assert.equal(retired.retiredSession, true, "`dispatcher/` no longer runs — nobody to ask");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#933: the report states its EXAMINED COUNT, so a zero means something", () => {
  const root = buildStrandedFixture();
  try {
    const text = formatStranded(strandedWork(root));
    assert.match(text, /^\d+ worktree\(s\) examined, \d+ carry uncommitted TRACKED changes/);
    assert.match(text, /NOTHING HAS BEEN REMOVED/, "and says so, because the prune beside it does remove");
    assert.match(text, /BRANCH PREFIX NAMES A RETIRED SESSION/, "the case with nobody to ask is called out");
    const empty = formatStranded({ examined: 12, stranded: [], unreadable: [] });
    assert.match(empty, /12 worktree\(s\) examined, 0 carry/,
      "and a clean host still reports what it walked — otherwise 'nothing found' and 'nothing looked at' "
      + "are the same line");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#933: the report NEVER removes — asserted on the injected runner's argv", () => {
  const root = buildStrandedFixture();
  const spawned: string[][] = [];
  try {
    const run = (cmd: string, args: string[], opts?: { cwd?: string }) => {
      spawned.push([cmd, ...args]);
      return execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
    };
    strandedWork(root, { run });
    assert.ok(spawned.length > 0, "this must not pass by having spawned nothing at all");
    const destructive = spawned.filter(([, ...a]) =>
      a.includes("remove") || a.includes("prune") || a.includes("clean") || a.includes("checkout"));
    assert.deepEqual(destructive, [],
      "a read-only report may run `worktree list`, `status`, `diff` and `rev-list` and nothing else");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#933: a worktree that CANNOT BE READ is counted and named, never dropped as clean", () => {
  const root = buildStrandedFixture();
  const gone = join(root, "wt-does-not-exist");
  try {
    assert.equal(trackedChanges(gone), "unknown",
      "a path that is not a readable worktree is `unknown`, never `{ files: 0 }`");
    const read = strandedWork(root, {
      run: (cmd: string, args: string[], opts?: { cwd?: string }) => (args[0] === "worktree"
        ? `${execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" })}\nworktree ${gone}\n`
        : execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" })),
    });
    assert.deepEqual(read.unreadable, [gone], "named, so somebody can go and look at it");
    assert.ok(!read.stranded.some((w) => w.path === gone), "and not counted among the stranded");
    assert.match(formatStranded(read), /COULD NOT BE READ/,
      "and the head line says so, because 'M carry changes' out of N is false if one of the N was skipped");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#1058: a merge status nobody could read is NOT rendered as 'not an ancestor'", () => {
  const root = buildStrandedFixture();
  try {
    const run = (cmd: string, args: string[], opts?: { cwd?: string }) => {
      if (args[0] === "merge-base") { const e = new Error("cannot ask"); (e as { status?: number }).status = 128; throw e; }
      return execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
    };
    const read = strandedWork(root, { run });
    assert.ok(read.stranded.length > 0, "this must not pass by having found nothing to report on");
    for (const worktree of read.stranded.filter((x) => x.branch !== null)) {
      assert.equal(worktree.onMain, "unknown",
        "an unreadable merge status is `unknown`, never `false` — `=== \"merged\"` is the collapse");
    }
    assert.doesNotMatch(formatStranded(read), /is not an ancestor of it/,
      "and the line must not make a positive claim about ancestry it could not establish");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const RECORDS = ["runs/board-snapshots/a.json", "runs/board-snapshots/b.json", "runs/c.json"];

/** A primary that ignores `/runs`, ONE merged and clean linked worktree, and `files` planted in its `runs/`. */
function buildRecordsFixture(files: string[]) {
  const root = primaryAtOrigin("a11y-prune-records-", { file: ".gitignore", content: "/runs\n", message: "base" });
  const worktree = join(root, "wt-records");
  git(root, "worktree", "add", "--quiet", "-b", "agent/records", worktree);
  for (const file of files) plantRecord(worktree, file);
  return { root, worktree };
}

function plantRecord(checkout: string, file: string) {
  mkdirSync(dirname(join(checkout, file)), { recursive: true });
  writeFileSync(join(checkout, file), `{"record":"${file}"}\n`);
}

testEach("#1373: three runs/ records ABSENT from the primary refuse the removal, naming 3 -- and all three survive", [
  {
    name: "ABSENT from the primary",
    primary: [],
    removedMessage: "a worktree holding the only copies of three records must not be removed",
    reason: /holds 3 of 3 runs\/ file\(s\)/,
  },
  {
    name: "THE INCIDENT'S SHAPE: an EMPTY reading on both sides never matches -- refused, never removed",
    primary: RECORDS,
    hash: () => "",
    removedMessage: "two EMPTY readings compared equal must never authorise a removal",
    reason: /holds 3 of 3 runs\/ file\(s\) not present, with a matching NON-EMPTY sha256/,
  },
], (testCase) => {
  const { root, worktree } = buildRecordsFixture(RECORDS);
  try {
    for (const file of testCase.primary) plantRecord(root, file);
    const report = pruneWorktrees(root, { now: LONG_AFTER(), hash: testCase.hash });
    assert.deepEqual(report.removed, [], testCase.removedMessage);
    assert.deepEqual(report.records.map((r) => r.path), [worktree]);
    assert.match(report.records[0].reason, testCase.reason);
    for (const file of RECORDS) assert.ok(existsSync(join(worktree, file)), `${file} must still be on disk`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

testEach("#1373: the same three records PRESENT in the primary with matching sha256 -- removed", [
  { name: "the same three records PRESENT in the primary with matching sha256", files: RECORDS, primary: RECORDS },
  { name: "CONTROL: a merged, clean worktree with NO runs/ records is removed as it always was", files: [], primary: [] },
], (testCase) => {
  const { root, worktree } = buildRecordsFixture(testCase.files);
  try {
    for (const file of testCase.primary) plantRecord(root, file);
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.records, []);
    assert.deepEqual(report.removed.map((r) => r.path), [worktree]);
    assert.equal(existsSync(worktree), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#1373: a non-empty runs/ that lists ZERO files is an EMPTY reading too -- refused, never 'nothing to lose'", () => {
  const { root, worktree } = buildRecordsFixture(RECORDS);
  try {
    const result = unverifiedRecords(worktree, root, { list: () => [] });
    assert.equal(result.refused, true);
    assert.match((result as { reason: string }).reason, /is not empty but ZERO files were listed/);
    assert.deepEqual(unverifiedRecords(worktree, null), { refused: true,
      reason: `${worktree} holds 3 runs/ file(s) and no primary checkout could be found to verify them against -- `
        + "refusing to remove it" }, "no primary to compare against is a refusal, not a pass");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#1373: the report prints the refusal and its reason under its own heading, never under `removed`", () => {
  const { root, worktree } = buildRecordsFixture(RECORDS);
  try {
    const text = formatAppliedReport(pruneWorktrees(root, { now: LONG_AFTER() }));
    assert.match(text, /^removed 0 worktree\(s\):\nrefused 1 worktree\(s\) holding runs\/ records not verified in the primary checkout/);
    assert.ok(text.includes(`  ${worktree}  (agent/records): ${worktree} holds 3 of 3 runs/ file(s)`));
    assert.ok(existsSync(join(worktree, RECORDS[0])));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#1373: two of three records verified is NOT enough -- the verified count must equal the listed count, naming 1 of 3", () => {
  const { root, worktree } = buildRecordsFixture(RECORDS);
  try {
    for (const file of RECORDS.slice(0, 2)) plantRecord(root, file);
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.removed, []);
    assert.match(report.records[0].reason, /holds 1 of 3 runs\/ file\(s\)[^:]*: runs\/c\.json$/);
    assert.ok(existsSync(join(worktree, "runs/c.json")), "the one unverified record must still be on disk");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2020: a STAMPED tree with no commit of its own is refused -- while a STAMPED delivered tree is still removed", () => {
  const { root, delivered, held } = buildHeldFixture();
  try {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.held.map((r) => r.path), [held],
      "the claimed tree must be the only one refused: it is merged, clean and hours idle, and every one of "
      + "those facts is also true of the delivered tree beside it");
    assert.ok(existsSync(held), "and it must still be on disk");
    assert.ok(report.removed.some((r) => r.path === delivered),
      "a branch whose own commits are merged into origin/main holds nothing anyone is waiting on -- it must "
      + "still be removed, or this is `stop pruning` wearing a better name");
    assert.equal(existsSync(delivered), false);
    assert.match(report.held[0].reason, /is stamped worker-capture and its HEAD is a commit on origin\/main's own first-parent line/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2020: `origin/main..HEAD` reads 0 on BOTH trees -- the count cannot tell them apart, first-parent membership can", () => {
  const { root, delivered, held, mainTip } = buildHeldFixture();
  try {
    for (const tree of [delivered, held]) {
      assert.equal(git(tree, "rev-list", "--count", "origin/main..HEAD").trim(), "0",
        "the measurement this fix rests on: 'no commits ahead' is true of a finished branch AND of one that "
        + "never committed, so a remedy written on that count would refuse or remove both together");
    }
    const mainLine = mainLineCommits(root);
    assert.equal(deliveredOwnCommit(held, mainLine), false);
    assert.equal(deliveredOwnCommit(delivered, mainLine), true);
    assert.ok(mainLine?.has(mainTip), "the merge commit is on main's own line; the branch tip it merged is not");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2020: an UNSTAMPED tree of the same shape is still removed -- the named gap, pinned rather than discovered", () => {
  const { root, held, unstamped } = buildHeldFixture();
  try {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.ok(report.removed.some((r) => r.path === unstamped));
    assert.equal(existsSync(unstamped), false);
    assert.deepEqual(report.held.map((r) => r.path), [held], "and the stamped tree beside it is still refused");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2020: a stamped tree whose delivery could not be determined is REFUSED, never guessed finished", () => {
  const { root, held } = buildHeldFixture();
  try {
    assert.equal(deliveredOwnCommit(held, null), "unknown", "no readable main line is not 'it delivered'");
    const refusal = heldByOwner(held, null);
    assert.equal(refusal.refused, true);
    assert.match((refusal as { reason: string }).reason, /could not be determined/);
    assert.equal(deliveredOwnCommit(held, new Set(["deadbeef"]), { run: () => { throw new Error("no"); } }), "unknown");
    assert.equal(mainLineCommits(realpathSync(tmpDir("a11y-no-main-"))), null,
      "a repository with no origin/main answers null -- never an empty Set, which would read as 'nothing is "
      + "on main's line' and make every stamped tree look delivered");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2020: the report prints the refusal and its owner under its own heading, never under `removed`", () => {
  const { root, held, delivered } = buildHeldFixture();
  try {
    const text = formatAppliedReport(pruneWorktrees(root, { now: LONG_AFTER() }));
    assert.match(text, /refused 1 HELD worktree\(s\) -- each line says what holds it/);
    assert.ok(text.includes(`  ${held}  (agent/held-1908): ${held} is stamped worker-capture`));
    assert.ok(text.includes(`  ${delivered}  (agent/delivered-1948)`), "and the delivered tree is named under `removed`");
    assert.doesNotMatch(text.split("refused 1 HELD")[0], new RegExp(held.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      "the held tree must not appear in the removed list above the heading");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

/**
 * `buildHeldFixture`, plus a stamped detached tree whose own commit has merged. Standing trees are detached and reused across rows, so one is held on what it is, not on where its HEAD sits.
 */
function buildStandingFixture() {
  const fixture = buildHeldFixture();
  const { root } = fixture;
  const standing = join(root, "wt-standing");
  git(root, "worktree", "add", "--quiet", "--detach", standing, fixture.mainTip);
  writeFileSync(join(standing, "policy.txt"), "work done in a standing tree\n");
  git(standing, "add", "policy.txt");
  git(standing, "commit", "-q", "-m", "work that lands from a detached tree");
  const tip = git(standing, "rev-parse", "HEAD").trim();
  git(root, "merge", "--no-ff", "--quiet", "-m", "Merge pull request #2149", tip);
  git(root, "update-ref", "refs/remotes/origin/main", git(root, "rev-parse", "HEAD").trim());
  stampWorktree(standing, "ceo");
  return { ...fixture, standing, standingTip: tip };
}

/**
 * The `.a11y-owner` entry must stay ignored, or every stamped tree reads DIRTY and never reaches the held check. A delivered tip is a second parent of main's merge, never a point on main's own line, while the held tree reads the same zero commits ahead, so that count cannot tell them apart. An unstamped tree is left unstamped, since `worktree-owner.ts` will not invent an owner and inventing one would name whoever ran the prune. Both halves are asserted in every test that asserts either, since an emptiness assertion about the held tree is only worth reading beside a tree that is still removed.
 */
function buildHeldFixture() {
  const root = primaryAtOrigin("a11y-prune-held-", { file: ".gitignore", content: "node_modules\n.a11y-owner\n", message: "base" });

  const delivered = join(root, "wt-delivered");
  git(root, "worktree", "add", "--quiet", "-b", "agent/delivered-1948", delivered);
  writeFileSync(join(delivered, "shipped.txt"), "the work\n");
  git(delivered, "add", "shipped.txt");
  git(delivered, "commit", "-q", "-m", "work that lands");
  git(root, "merge", "--no-ff", "--quiet", "-m", "Merge pull request #1948", "agent/delivered-1948");
  const mainTip = git(root, "rev-parse", "HEAD").trim();
  git(root, "update-ref", "refs/remotes/origin/main", mainTip);
  assert.notEqual(git(delivered, "rev-parse", "HEAD").trim(), mainTip,
    "the fixture is broken if the branch fast-forwarded: a delivered tip must be a second parent, or this "
    + "fixture proves nothing about the line it is meant to be off");
  stampWorktree(delivered, "worker-capture");

  const held = join(root, "wt-held");
  git(root, "worktree", "add", "--quiet", "-b", "agent/held-1908", held, mainTip);
  mkdirSync(join(held, "node_modules"), { recursive: true });
  writeFileSync(join(held, "node_modules", "installed.txt"), "ignored by the primary\n");
  stampWorktree(held, "worker-capture");

  const unstamped = join(root, "wt-unstamped");
  git(root, "worktree", "add", "--quiet", "-b", "agent/unstamped-1908", unstamped, mainTip);
  return { root, delivered, held, unstamped, mainTip };
}

test("#2149: a stamped DETACHED tree whose own work has merged is REFUSED -- while a delivered ROW tree and an unstamped tree are still removed", () => {
  const { root, standing, delivered, unstamped, standingTip } = buildStandingFixture();
  try {
    const mainLine = mainLineCommits(root);
    assert.equal(deliveredOwnCommit(standing, mainLine), true);
    assert.equal(mainLine?.has(standingTip), false);
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.ok(report.held.some((r) => r.path === standing), "the standing tree must be refused after its work merged");
    assert.ok(existsSync(standing), "and still on disk");
    assert.match(report.held.find((r) => r.path === standing)?.reason ?? "", /stamped ceo and its HEAD is detached/);
    assert.ok(report.removed.some((r) => r.path === delivered),
      "a stamped tree ON ITS OWN BRANCH whose work merged is a disposable row tree and must still be removed");
    assert.ok(report.removed.some((r) => r.path === unstamped), "and a tree with no claim on it is still removed");
    assert.equal(existsSync(delivered), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2149: the same standing tree is refused straight from `heldByOwner`, with a delivered row tree as the control in one call", () => {
  const { root, standing, delivered } = buildStandingFixture();
  try {
    const mainLine = mainLineCommits(root);
    assert.equal(heldByOwner(standing, mainLine).refused, true);
    assert.deepEqual(heldByOwner(delivered, mainLine), { refused: false },
      "the gate answers at all: a branch-attached delivered tree passes through it");
    assert.equal(hasOwnBranch(standing), false);
    assert.equal(hasOwnBranch(delivered), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2149: a stamped tree whose branch state cannot be read is REFUSED, never read as a disposable row tree", () => {
  const { root, delivered } = buildStandingFixture();
  try {
    const failing = () => { throw new Error("no"); };
    assert.equal(hasOwnBranch(delivered, { run: failing }), "unknown");
    assert.equal(hasOwnBranch(delivered, { run: () => "\n" }), "unknown");
    const refusal = heldByOwner(delivered, mainLineCommits(root), { run: failing });
    assert.equal(refusal.refused, true);
    assert.match((refusal as { reason: string }).reason, /whether it has a branch of its own could not be determined/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

/**
 * A worktree's own `.gitignore` is pinned at its checkout commit, so the primary's rules decide, never `--untracked-files=no`, which would hide a brand-new file nobody added. On the host the symlinks point into the primary's `node_modules`, so a recursive delete that followed one would empty it. The link target holds a file, so a delete that followed the link would show.
 */
function buildPinnedIgnoreFixture() {
  const root = initRepo("a11y-prune-pinned-ignore-");
  writeFileSync(join(root, "base.txt"), "base\n");
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  git(root, "add", "base.txt", ".gitignore");
  git(root, "commit", "-q", "-m", "base, with the anchored ignore rule");
  const baseSha = git(root, "rev-parse", "HEAD").trim();
  git(root, "update-ref", "refs/remotes/origin/main", baseSha);

  const pinned = join(root, "wt-pinned");
  const genuine = join(root, "wt-genuine");
  const alsoModified = join(root, "wt-modified");
  for (const [path, branch] of [[pinned, "agent/pinned"], [genuine, "agent/genuine"],
    [alsoModified, "agent/modified"]] as const) {
    git(root, "worktree", "add", "--quiet", "-b", branch, path, baseSha);
  }

  const linkTarget = join(root, "shared-node-modules");
  mkdirSync(join(linkTarget, "some-package"), { recursive: true });
  writeFileSync(join(linkTarget, "some-package", "index.js"), "module.exports = 1;\n");
  for (const path of [pinned, alsoModified]) {
    execFileSync("ln", ["-s", linkTarget, join(path, "node_modules")], { encoding: "utf8" });
  }
  writeFileSync(join(genuine, "notes.txt"), "work nobody has added yet\n");
  writeFileSync(join(alsoModified, "base.txt"), "edited, and tracked\n");

  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  git(root, "commit", "-q", "-am", "#1983/#1994: unanchored, so a symlink matches too");
  git(root, "update-ref", "refs/remotes/origin/main", git(root, "rev-parse", "HEAD").trim());
  return { root, pinned, genuine, alsoModified, linkTarget };
}

test("#2012 REPRODUCE: the pinned tree's OWN `.gitignore` lacks the rule, and that is why it read dirty", () => {
  const { root, pinned } = buildPinnedIgnoreFixture();
  try {
    assert.equal(git(pinned, "show", "HEAD:.gitignore"), "node_modules/\n",
      "the row's own check: `git show HEAD:.gitignore | grep -qx node_modules` FAILS in all 84");
    assert.equal(git(root, "show", "HEAD:.gitignore"), "node_modules\n", "while today's main has it");
    assert.equal(git(pinned, "status", "--porcelain"), "?? node_modules\n",
      "the exact string the first scheduled firing read in 84 worktrees");
    assert.equal(isWorkingTreeClean(pinned), false,
      "and with no ignore authority the answer is unchanged -- so nothing below can pass by the status "
      + "read having quietly changed");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2012: the PRIMARY's rules decide -- an ignorable-only tree is clean, and names what must be cleared", () => {
  const { root, pinned } = buildPinnedIgnoreFixture();
  try {
    const read = cleanliness(pinned, { ignoreAuthority: root });
    assert.equal(read.clean, true, "today's main ignores `node_modules`, so it is not work");
    assert.deepEqual(read.ignorable, ["node_modules"],
      "and the path is carried out, because `git worktree remove` runs its own `git status` and would "
      + "otherwise refuse the very tree this run just decided to take");
    assert.equal(classify({ merge: "merged", workingTreeClean: read.clean, contentMerged: false, recentlyActive: false }),
      "remove", "REMOVE rather than DIRTY -- the row's Done-when, at the verdict itself");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2012 THE OTHER DIRECTION: an untracked file nothing ignores is still work, and a tracked edit still refuses", () => {
  const { root, genuine, alsoModified } = buildPinnedIgnoreFixture();
  try {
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
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2012: an ignore question that could NOT be asked is `unknown`, never `clean` and never `dirty`", () => {
  const { root, pinned } = buildPinnedIgnoreFixture();
  try {
    assert.equal(ignoredByAuthority(join(root, "no-such-checkout"), "node_modules"), "unknown",
      "an authority that is not a repository cannot answer; 128 is not 1");
    assert.equal(ignoredByAuthority(root, ["..", "..", "..", "etc", "passwd"].join("/")), "unknown",
      "and neither is a path outside it");
    const unaskable = cleanliness(pinned, {
      ignoreAuthority: root,
      run: (cmd: string, args: string[], opts?: { cwd?: string }) => {
        if (args[0] === "check-ignore") { const e = new Error("cannot ask"); (e as { status?: number }).status = 128; throw e; }
        return execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
      },
    });
    assert.equal(unaskable.clean, "unknown");
    assert.deepEqual(unaskable.ignorable, [], "and an unanswered question hands nothing to the deleter");
    assert.equal(classify({ merge: "merged", workingTreeClean: unaskable.clean, contentMerged: false, recentlyActive: false }),
      "inconclusive");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2012 END TO END: the prune removes the pinned tree, refuses the other two, and never follows the symlink", () => {
  const { root, pinned, genuine, alsoModified, linkTarget } = buildPinnedIgnoreFixture();
  try {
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
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2012: a tree git already reads as clean clears NOTHING -- the ordinary path is untouched", () => {
  const { root, merged, standing } = buildFixtureRepo();
  try {
    assert.deepEqual(cleanliness(merged, { ignoreAuthority: root }), { clean: true, ignorable: [] },
      "nothing untracked at all, so the authority is never consulted");
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.removed.map((r) => r.cleared), [[], []],
      "both removals clear nothing");
    assert.deepEqual(report.removed.map((r) => r.path).sort(), [merged, standing].sort());
    assert.doesNotMatch(formatAppliedReport(report), /cleared, ignored by the primary checkout/,
      "and the report says nothing about clearing, because nothing was cleared");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2012: a tree whose ignorable paths could NOT be cleared is DIRTY, never removed and never forced", () => {
  const { root, pinned, genuine, alsoModified } = buildPinnedIgnoreFixture();
  try {
    const report = pruneWorktrees(root, {
      now: LONG_AFTER(),
      run: (cmd: string, args: string[], opts?: { cwd?: string }) => {
        if (args[0] === "clean") { const e = new Error("cannot clear"); (e as { status?: number }).status = 128; throw e; }
        return execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
      },
    });
    assert.deepEqual(report.removed, [], "nothing is removed when the tree could not be made removable");
    assert.deepEqual(report.dirty.map((r) => r.path).sort(), [pinned, genuine, alsoModified].sort(),
      "and the pinned tree joins the two that carry real work -- exactly where it sat before this change");
    assert.equal(existsSync(pinned), true);
    assert.equal(existsSync(join(pinned, "node_modules")), true, "and its untracked path is still there");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

/**
 * Installs the fake code host holding `rows`, and returns the row numbers each read was asked about, in order. A row the table does not hold is one the read cannot find, which is how a refused read looks to the caller. The code host's executor is never run, so the claim and the closed-row check are called with none.
 *
 * @param rows the rows by number, each with its state and labels
 */
function seededRows(rows: Record<number, { state?: string; labels: string[] }>) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = homeProjectDeclaration().tracker.find((tracker) => tracker.key === "")?.repo ?? world.repo;
  for (const [number, { state = "OPEN", labels }] of Object.entries(rows)) world.rows.set(Number(number), fakeRow(world, Number(number), { state: state as "OPEN" | "CLOSED", labels }));
  const asked: number[] = [];
  const operations = host.rows as unknown as Record<"rowStateAndLabelsOf" | "rowStateOf", (request: { number: number }) => unknown>;
  for (const name of ["rowStateAndLabelsOf", "rowStateOf"] as const) {
    const read = operations[name];
    operations[name] = (request) => { asked.push(request.number); return read(request); };
  }
  substituteCodeHost(host);
  return { asked };
}
const logLines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);

test("#2782 DONE-WHEN 3: an UNSTAMPED tree whose row still carries a session label is REFUSED, and the delivered tree beside it is still removed", () => {
  const { root, delivered, unstamped } = buildHeldFixture();
  const log = join(root, "..", `removal-${Date.now()}.log`);
  try {
    seededRows({ 1908: { labels: ["in-progress", "session:worker-1908"] }, 1948: { labels: [] } });
    const report = pruneWorktrees(root, { now: LONG_AFTER(), claim: (tree) => claimRefusal(tree),
      record: (line) => recordRemoval(line, { env: { [REMOVAL_LOG_ENV]: log } }) });
    assert.ok(report.held.some((r) => r.path === unstamped && /still carries session:worker-1908/.test(r.reason)),
      "the row's claim is the source of truth: #2020's owner-file check answered `unstamped`, which it reads as nobody's");
    assert.ok(existsSync(unstamped), "and the tree is still on disk");
    assert.ok(report.removed.some((r) => r.path === delivered), "an unclaimed row's delivered tree must still be removed");
    assert.equal(logLines(log).some((entry) => entry.path === unstamped), false, "a refused tree is not a removal, so it writes no removal line");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(log, { force: true }); }
});

test("#2782: a row the prune could not READ refuses the tree -- it never reads as unclaimed", () => {
  const { root, delivered } = buildHeldFixture();
  try {
    seededRows({ 1908: { labels: [] } });
    const report = pruneWorktrees(root, { now: LONG_AFTER(), claim: (tree) => claimRefusal(tree) });
    assert.ok(report.held.some((r) => r.path === delivered && /claim could not be read/.test(r.reason)));
    assert.ok(existsSync(delivered));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2782 DONE-WHEN 1: a removal writes `removing` BEFORE the delete and `removed` after, naming the tree, branch, caller and owner file", () => {
  const { root, delivered } = buildHeldFixture();
  const log = join(root, "..", `removal-${Date.now()}-b.log`);
  try {
    const seenBeforeDelete: string[] = [];
    pruneWorktrees(root, { now: LONG_AFTER(),
      record: (line) => recordRemoval(line, { env: { [REMOVAL_LOG_ENV]: log } }),
      remove: (path, { run }) => { seenBeforeDelete.push(...logLines(log).map((entry) => entry.event)); run("git", ["worktree", "remove", path], { cwd: root }); } });
    const mine = logLines(log).filter((entry) => entry.path === delivered);
    assert.deepEqual(mine.map((entry) => entry.event), ["removing", "removed"]);
    assert.deepEqual(seenBeforeDelete.filter((e) => e === "removing").length > 0, true, "the line exists when the delete begins, so a crash mid-delete is still a line");
    assert.equal(mine[0].owner, "worker-capture", "the owner file is read at the moment of removal, while it still exists");
    assert.equal(mine[0].branch, "agent/delivered-1948");
    assert.equal(mine[0].caller, "prune-worktrees.ts");
    assert.match(mine[0].reason, /merged, clean, inactive and not held/);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(log, { force: true }); }
});

test("#2782: a log that cannot be written REFUSES the removal -- a delete nobody can see is the defect", () => {
  const { root, delivered } = buildHeldFixture();
  try {
    const report = pruneWorktrees(root, { now: LONG_AFTER(), record: () => { throw new Error("ENOSPC"); } });
    assert.ok(existsSync(delivered), "nothing was deleted");
    assert.ok(report.held.some((r) => r.path === delivered && /removal log could not be written/.test(r.reason)));
    assert.equal(report.removed.length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2782: the DRY RUN reads the same claim and writes no removal line", () => {
  const { root, unstamped } = buildHeldFixture();
  try {
    const lines: unknown[] = [];
    seededRows({ 1908: { labels: ["session:worker-1908"] }, 1948: { labels: [] } });
    const report = pruneWorktrees(root, { now: LONG_AFTER(), dryRun: true, claim: (tree) => claimRefusal(tree),
      record: (line) => { lines.push(line); } });
    assert.ok(report.held.some((r) => r.path === unstamped), "the listing is the tool's own answer, claim included");
    assert.deepEqual(lines, [], "nothing was removed, so nothing is logged as removed");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const scratchDir = () => mkdtempSync(join(tmpdir(), "worktree-removal-"));

test("rowCandidates reads the row off every spelling this repo has used, and off nothing else", () => {
  assert.deepEqual(rowCandidates({ path: "/r/wt-2623", branch: "agent/2623-followup-walkscope-treewide" }), [2623],
    "the prefix spelling wt-2623 actually had, and the directory, name ONE row between them");
  assert.deepEqual(rowCandidates({ path: "/r/wt-2782", branch: "agent/a-claimed-row-s-2782" }), [2782]);
  assert.deepEqual(rowCandidates({ path: "/r/wt-100", branch: "agent/other-200" }).sort(), [100, 200],
    "a tree whose two names disagree asks about both, and any claimed one refuses");
  assert.deepEqual(rowCandidates({ path: "/r/wt-2623", branch: null }), [2623], "a detached tree still has its directory");
  assert.deepEqual(rowCandidates({ path: "/r/role-engineer", branch: "dispatcher/merge" }), [],
    "a standing tree names no row, so there is no claim to read");
});

test("#3850: rowsClosed is true only when EVERY row the tree names is CLOSED, whatever labels the closed row kept", () => {
  const closed = seededRows({ 20: { state: "CLOSED", labels: ["session:worker-20"] }, 21: { state: "CLOSED", labels: [] } });
  assert.deepEqual(rowsClosed({ path: "/r/wt-20", branch: null }), { closed: true },
    "a closed row's leftover session label is the debris this release exists for");
  assert.deepEqual(rowsClosed({ path: "/r/wt-20", branch: "agent/other-21" }), { closed: true });
  assert.deepEqual(closed.asked.sort(), [20, 20, 21], "and each row is read");
});

test("#3850: rowsClosed is FALSE for an open row, a row that cannot be read, and a tree that names no row", () => {
  seededRows({ 30: { state: "CLOSED", labels: [] }, 31: { labels: [] } });
  const open = rowsClosed({ path: "/r/wt-30", branch: "agent/other-31" });
  assert.equal(open.closed, false);
  assert.match((open as { reason: string }).reason, /row #31 is open/, "one open row among closed ones keeps the tree");
  const unreadable = rowsClosed({ path: "/r/wt-32", branch: null });
  assert.equal(unreadable.closed, false);
  assert.match((unreadable as { reason: string }).reason, /row #32 could not be read/, "could not ask is never closed");
  const none = seededRows({});
  const standing = rowsClosed({ path: "/r/role-engineer", branch: "dispatcher/merge" });
  assert.equal(standing.closed, false);
  assert.match((standing as { reason: string }).reason, /names no row/);
  assert.deepEqual(none.asked, [], "a tree naming no row costs no API call");
});

test("claimRefusal REFUSES a tree whose open row carries a session label -- the copy in .a11y-owner is not consulted", () => {
  const { asked } = seededRows({ 2623: { labels: ["in-progress", "session:worker-2623"] } });
  const refusal = claimRefusal({ path: "/r/wt-2623", branch: null });
  assert.equal(refusal.refused, true);
  assert.match((refusal as { reason: string }).reason, /row #2623, which still carries session:worker-2623/);
  assert.deepEqual(asked, [2623]);
});

test("claimRefusal does NOT refuse an unclaimed row, a CLOSED row that kept debris labels, or the session removing its own tree", () => {
  seededRows({ 10: { labels: ["ready"] } });
  assert.deepEqual(claimRefusal({ path: "/r/wt-10", branch: null }), { refused: false });
  seededRows({ 11: { state: "CLOSED", labels: ["session:worker-11"] } });
  assert.deepEqual(claimRefusal({ path: "/r/wt-11", branch: null }), { refused: false },
    "a closed row's leftover label is debris (ready-label-audit says so); refusing on it would leak every finished tree");
  seededRows({ 12: { labels: ["session:worker-12"] } });
  assert.deepEqual(claimRefusal({ path: "/r/wt-12", branch: null }, { except: "worker-12" }), { refused: false });
  seededRows({ 12: { labels: ["session:worker-99"] } });
  assert.equal(claimRefusal({ path: "/r/wt-12", branch: null }, { except: "worker-12" }).refused, true,
    "`except` names ONE session; somebody else's claim on the same row still refuses");
});

test("claimRefusal: a row it could not READ is refused, never read as unclaimed -- and a tree naming no row asks nothing", () => {
  seededRows({});
  const refusal = claimRefusal({ path: "/r/wt-404", branch: null });
  assert.equal(refusal.refused, true);
  assert.match((refusal as { reason: string }).reason, /claim could not be read.*unanswered question/s);
  const none = seededRows({});
  assert.deepEqual(claimRefusal({ path: "/r/role-x", branch: null }), { refused: false });
  assert.deepEqual(none.asked, [], "a standing tree spends no API call");
});

test("recordRemoval appends one JSON line naming the tree, the asker, the reason and the owner file's content", () => {
  const dir = scratchDir();
  try {
    const tree = join(dir, "wt-2623");
    mkdirSync(tree);
    writeFileSync(join(tree, ".a11y-owner"), "worker-2623\n");
    const env = { [REMOVAL_LOG_ENV]: join(dir, "logs", "worktree-removals") };
    recordRemoval({ path: tree, caller: "prune-worktrees.ts", reason: "merged", event: "removing", branch: "agent/x-2623" }, { env });
    recordRemoval({ path: tree, caller: "prune-worktrees.ts", reason: "merged", event: "removed" }, { env });
    const lines = readFileSync(removalLogPath(env), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(lines.length, 2, "appended, never overwritten");
    assert.deepEqual(lines.map((entry) => entry.event), ["removing", "removed"]);
    assert.equal(lines[0].owner, "worker-2623");
    assert.equal(lines[0].path, tree);
    assert.equal(lines[0].caller, "prune-worktrees.ts");
    assert.match(lines[0].at, /^\d{4}-\d{2}-\d{2}T/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("recordRemoval THROWS when the line cannot be written, so the caller can refuse the delete", () => {
  const dir = scratchDir();
  try {
    assert.throws(() => recordRemoval({ path: "/r/wt-1", caller: "x", reason: "y", event: "removing" },
      { env: { [REMOVAL_LOG_ENV]: join(dir, "log") }, append: () => { throw new Error("ENOSPC"); } }), /ENOSPC/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("nestedWorktrees finds a worktree at any depth a scratchpad nests it, skips node_modules, and worktreeBranch reads its branch", () => {
  const dir = scratchDir();
  try {
    const tree = join(dir, "scratchpad", "wt-2623");
    const gitdir = join(dir, "gitdirs", "wt-2623");
    mkdirSync(tree, { recursive: true });
    mkdirSync(gitdir, { recursive: true });
    writeFileSync(join(tree, ".git"), `gitdir: ${gitdir}\n`);
    writeFileSync(join(gitdir, "HEAD"), "ref: refs/heads/agent/2623-followup\n");
    mkdirSync(join(dir, "scratchpad", "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(dir, "scratchpad", "node_modules", "pkg", ".git"), "gitdir: nowhere\n");
    mkdirSync(join(dir, "plain"), { recursive: true });
    assert.deepEqual(nestedWorktrees(dir), [tree], "the worktree is found; a `.git` under node_modules and a plain directory are not");
    assert.equal(worktreeBranch(tree), "agent/2623-followup");
    writeFileSync(join(gitdir, "HEAD"), "0123456789012345678901234567890123456789\n");
    assert.equal(worktreeBranch(tree), null, "a detached HEAD names no branch");
    assert.equal(worktreeBranch(join(dir, "plain")), null, "a directory that is not a worktree names none either");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
