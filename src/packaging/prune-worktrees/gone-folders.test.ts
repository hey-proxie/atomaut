/** HEY-364: a registered worktree whose folder is gone is taken off git's register, and only a folder that stands and cannot be read is inconclusive. */
import { committedIn, LONG_AFTER, newRepository, pruneWorktrees, repositoryAt, withRemoved } from "./prune-worktrees-fixture.ts";

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import { forgetActivation } from "../../plugins/active.ts";
import type { WorktreeGit } from "../../prune-worktrees/index.types.ts";
import { formatAppliedReport, formatDryRunReport, formatStranded, SALVAGE_REF_PREFIX, strandedWork } from "../../prune-worktrees/prune-worktrees-program.ts";
import type { MemoryRepository } from "../../prune-worktrees/worktree-git-memory.ts";
import type { RunBody } from "../index.types.ts";
import type { RegisteredTree } from "./gone-folders.types.ts";

afterEach(() => forgetActivation());

/** The ticket's two trees: a detached one whose folder is gone (`.../scratchpad/base`), and one that stands and cannot be read. */
function goneAndUnreadable() {
  const repository = newRepository();
  mkdirSync(join(repository.root, "scratchpad"));
  const gone = repository.addTree("scratchpad/base", { detached: true });
  const unreadable = repository.addTree("unreadable", { detached: true });
  rmSync(gone, { recursive: true });
  return { repo: repository, root: repository.root, gone, unreadable };
}

/** The `git` of `repo`, which cannot read the status of the tree at `path`. */
const cannotRead = ({ git }: MemoryRepository, path: string): WorktreeGit => ({
  ...git,
  statusOf: (tree) => (tree === path ? "unknown" : git.statusOf(tree)),
  changedFileCount: (tree) => (tree === path ? "unknown" : git.changedFileCount(tree)),
});

const paths = (trees: RegisteredTree[]) => trees.map(({ path }) => path);
const registeredAt = (root: string) => paths(repositoryAt(root).git.registrations());

test("the registration of a gone folder is taken away and said once; a folder that cannot be read stays inconclusive", () => {
  const { repo, root, gone, unreadable } = goneAndUnreadable();
  withRemoved([root], () => {
    const git = cannotRead(repo, unreadable);
    const report = pruneWorktrees(root, { git, now: LONG_AFTER() });
    assert.deepEqual(paths(report.gone), [gone]);
    assert.deepEqual(paths(report.inconclusive), [unreadable]);
    assert.deepEqual(registeredAt(root), [root, unreadable]);
    assert.match(formatAppliedReport(report), /^took away the registration of 1 worktree\(s\) whose folder is gone:\n {2}.*scratchpad\/base {2}\(detached\)$/m);
    const stranded = strandedWork(root, { git });
    assert.deepEqual([stranded.examined, stranded.unreadable], [1, [unreadable]]);
    assert.doesNotMatch(formatStranded(stranded), /scratchpad/);
    const applied = pruneWorktrees(root, { git, now: LONG_AFTER() });
    assert.doesNotMatch(formatAppliedReport(applied), /whose folder is gone/);
  });
});

test("a dry run says what it would take away and changes nothing, and the stranded report still leaves the gone folder out", () => {
  const { root, gone } = goneAndUnreadable();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { dryRun: true, now: LONG_AFTER() });
    assert.deepEqual(paths(report.gone), [gone]);
    assert.match(formatDryRunReport(report), /^WOULD take away the registration of 1 worktree/m);
    assert.ok(registeredAt(root).includes(gone));
    assert.deepEqual(repositoryAt(root).salvageRefs(), []);
    assert.deepEqual(report.inconclusive, []);
    assert.deepEqual(strandedWork(root, { git: repositoryAt(root).git }).unreadable, []);
  });
});

/** A detached tree with a commit `origin/main` lacks, its folder then removed. */
function goneWithItsOwnCommit() {
  const repository = newRepository();
  const gone = repository.addTree("base", { detached: true });
  const commit = committedIn(repository, gone, { file: "only-here.txt", content: "work\n" });
  rmSync(gone, { recursive: true });
  return { repo: repository, root: repository.root, gone, commit };
}

test("a detached commit main lacks is pinned before its registration goes, and the report names the pin", () => {
  const { repo, root, commit } = goneWithItsOwnCommit();
  withRemoved([root], () => {
    const report = pruneWorktrees(root);
    const [[ref, pinned]] = repo.salvageRefs();
    assert.ok(ref.startsWith(`${SALVAGE_REF_PREFIX}base-`) && ref.includes("-head-"));
    assert.equal(pinned, commit);
    assert.match(formatAppliedReport(report), new RegExp(`pinned at ${ref}`));
    assert.deepEqual(registeredAt(root), [root]);
  });
});

test("a pin that cannot be read back keeps every registration and says why", () => {
  const { repo, root, gone } = goneWithItsOwnCommit();
  withRemoved([root], () => {
    repo.fail("createRef", new Error("no space left"));
    const report = pruneWorktrees(root);
    assert.deepEqual(paths(report.goneKept), [gone]);
    assert.ok(registeredAt(root).includes(gone));
    assert.match(formatAppliedReport(report), /kept the registration of 1 worktree[^\n]*\n[^\n]*could not be pinned[^\n]*no space left/);
  });
});

test("what a gone tree had staged is pinned before its registration goes", () => {
  const repository = newRepository();
  const gone = repository.addTree("base");
  repository.write(gone, "app.txt", "one\nstaged\n");
  repository.stage(gone, "app.txt");
  rmSync(gone, { recursive: true });
  withRemoved([repository.root], () => {
    const report = pruneWorktrees(repository.root);
    const [[ref, pinned]] = repository.salvageRefs();
    assert.equal(repository.fileAt(pinned, "app.txt"), "one\nstaged\n");
    assert.deepEqual(report.gone.map(({ salvaged }) => salvaged), [[ref]]);
  });
});

test("a tree that cannot be pinned keeps its registration and blocks no other", () => {
  const { repo, root, gone } = goneWithItsOwnCommit();
  const other = repo.addTree("other");
  rmSync(other, { recursive: true });
  withRemoved([root], () => {
    repo.fail("createRef");
    const report = pruneWorktrees(root);
    assert.deepEqual([paths(report.gone), paths(report.goneKept)], [[other], [gone]]);
    assert.deepEqual(registeredAt(root), [root, gone]);
  });
});

test("a shield lock a dead run left on a gone folder is taken off, and the registration goes", () => {
  const { root, gone } = goneAndUnreadable();
  withRemoved([root], () => {
    repositoryAt(root).git.lockTree(gone, "prune-worktrees: spared while git prunes the others");
    const report = pruneWorktrees(root);
    assert.deepEqual([paths(report.gone), paths(report.held)], [[gone], []]);
  });
});

test("an unlock git refuses still reports what the prune took", () => {
  const { repo, root, gone, unreadable } = goneAndUnreadable();
  withRemoved([root], () => {
    rmSync(join(unreadable, ".git"));
    repo.fail("unlockTree");
    const report = pruneWorktrees(root);
    assert.deepEqual([paths(report.gone), paths(report.goneKept)], [[gone], []]);
  });
});

test("a locked registration is listed as HELD, with git's reason", () => {
  const { root, gone } = goneAndUnreadable();
  withRemoved([root], () => {
    repositoryAt(root).git.lockTree(gone, "on a stick");
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(paths(report.held), [gone]);
    assert.match(report.held[0].reason, /folder is gone.*locked \(on a stick\)/);
    assert.ok(registeredAt(root).includes(gone));
  });
});

test("a tree that stands without its .git file keeps its registration while the gone one is taken", () => {
  const { root, gone, unreadable } = goneAndUnreadable();
  withRemoved([root], () => {
    rmSync(join(unreadable, ".git"));
    const report = pruneWorktrees(root);
    assert.deepEqual(paths(report.gone), [gone]);
    assert.ok(registeredAt(root).includes(unreadable));
    assert.equal(repositoryAt(root).git.registrations().find(({ path }) => path === unreadable)?.locked, null);
    assert.equal(existsSync(unreadable), true);
  });
});

test("a lock git refuses keeps every registration and takes nothing", () => {
  const { repo, root, gone, unreadable } = goneAndUnreadable();
  withRemoved([root], () => {
    rmSync(join(unreadable, ".git"));
    repo.fail("lockTree", new Error("is not a working tree"));
    const report = pruneWorktrees(root);
    assert.deepEqual(paths(report.goneKept), [gone]);
    assert.deepEqual(registeredAt(root), [root, gone, unreadable]);
  });
});

test("a folder behind one that may not be searched is not read as gone", { skip: process.getuid?.() === 0 }, () => {
  const repository = newRepository();
  mkdirSync(join(repository.root, "closed"));
  const behind = repository.addTree("closed/tree", { detached: true });
  withRemoved([repository.root], () => {
    const report = withClosed(join(repository.root, "closed"), () => pruneWorktrees(repository.root, { git: cannotRead(repository, behind), now: LONG_AFTER() }));
    assert.deepEqual([paths(report.gone), paths(report.goneKept)], [[], []]);
    assert.deepEqual(paths(report.inconclusive), [behind]);
  });
});

/** What `body` returns while `folder` may not be searched. */
function withClosed<T>(folder: string, body: RunBody<T>): T {
  try {
    chmodSync(folder, 0o000);
    return body();
  } finally {
    chmodSync(folder, 0o755);
  }
}

test("the monitoring rules count none of the report's new lines as an error, on the prune's unit", () => {
  const { root } = goneWithItsOwnCommit();
  withRemoved([root], () => {
    const unit = "a11ign-worktree-prune.service";
    const levels = formatAppliedReport(pruneWorktrees(root)).split("\n").map((line) => shapeOf({ _SYSTEMD_USER_UNIT: unit }, line).level);
    assert.deepEqual([...new Set(levels)], ["info"]);
  });
});
