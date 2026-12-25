/**
 * The faults no test caught when the prune's git questions went behind a port: a question that could not be asked read as an answer, and two facts read too widely.
 * The prune asks some questions of a tree twice, so two cases fail only the second asking: a tree can stop being readable between them.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every prune here is handed its own `claim` and `rowsClosed`, so no `gh` is spawned.
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { after, test } from "node:test";
import { BASE, NOBODY_CLAIMS, QUIET, REMOVE_BY_REF, UNWRITABLE_LOG, buildPrimary, committedTree, editedTree, pruneWorktrees, salvageRefs, sha, stampWorktree, tree } from "./prune-worktrees-fixture.ts";
import type { PathAskOrFailed, PathAsk } from "./unanswered-questions.types.ts";

after(() => { rmSync(BASE, { recursive: true, force: true }); });

/** `ask` for its first answer, and `"unknown"` from the second asking on. */
function onceThen<T>(ask: PathAsk<T>): PathAskOrFailed<T, "unknown"> {
  let asked = 0;
  return (path) => {
    asked += 1;
    return asked === 1 ? ask(path) : "unknown";
  };
}

test("a tree whose status could not be read is inconclusive, never clean: it stays", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-unread-status");
  primary.repo.fail("statusOf");
  const report = pruneWorktrees(primary, { now: QUIET(), claim: NOBODY_CLAIMS });
  assert.deepEqual(report.removed, []);
  assert.deepEqual(report.inconclusive.map((r) => r.path), [path]);
  assert.ok(existsSync(path));
});

test("a dirty tree whose activity could not be read is inconclusive, not active and not salvaged", () => {
  const { primary, path } = editedTree("wt-unread-activity", "one\nan edit\n");
  primary.repo.fail("gitDirOf");
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.inconclusive.map((r) => r.path), [path]);
  assert.deepEqual([report.active, report.removed, salvageRefs(primary)], [[], [], []]);
});

test("a recoverable tree whose second status read fails is inconclusive, never taken to hold nothing", () => {
  const primary = buildPrimary();
  const path = committedTree(primary, "wt-unread-twice");
  const git = { ...primary.repo.git, statusOf: onceThen(primary.repo.git.statusOf) };
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF, git });
  assert.deepEqual(report.removed, []);
  assert.deepEqual(report.inconclusive.map((r) => r.path), [path]);
  assert.ok(existsSync(path));
});

test("a stamped tree whose quiet could not be read stays held, and a closed row does not release it", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-unread-quiet");
  stampWorktree(path, "worker-gone");
  const git = { ...primary.repo.git, gitDirOf: onceThen(primary.repo.git.gitDirOf) };
  const report = pruneWorktrees(primary, { now: QUIET(), claim: NOBODY_CLAIMS, rowsClosed: () => ({ closed: true }), git });
  assert.deepEqual(report.removed, []);
  assert.deepEqual(report.held.map((r) => r.path), [path]);
  assert.ok(existsSync(path));
});

test("a branch with one commit cherry-picked and one not is DIRTY, never reported as content already on main", () => {
  const primary = buildPrimary();
  const path = committedTree(primary, "wt-half-picked");
  const picked = sha(primary, path);
  primary.repo.write(path, "second.txt", "only on this branch\n");
  primary.repo.commit(path);
  primary.repo.cherryPickIntoMain(picked);
  const report = pruneWorktrees(primary, { now: QUIET(), claim: NOBODY_CLAIMS });
  assert.deepEqual(report.cherryPicked, []);
  assert.deepEqual(report.dirty.map((r) => r.path), [path]);
});

test("a salvage ref for the same content on an older commit is not reused: the new pin sits on HEAD", () => {
  const { primary, path } = editedTree("wt-moved-head", "one\nthe same edit\n");
  pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF, record: UNWRITABLE_LOG });
  assert.equal(salvageRefs(primary).length, 1, "the first run pinned the work and could not remove the tree");
  primary.repo.stash(path);
  primary.repo.commit(path);
  primary.repo.write(path, "app.txt", "one\nthe same edit\n");
  const head = sha(primary, path);
  const report = pruneWorktrees(primary, { now: QUIET() + 5000, ...REMOVE_BY_REF });
  const [ref] = report.removed[0].salvaged ?? [];
  assert.equal(primary.repo.parentOf(sha(primary, ref)), head);
  assert.equal(salvageRefs(primary).length, 2);
});
