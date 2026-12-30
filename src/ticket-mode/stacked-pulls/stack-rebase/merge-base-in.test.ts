import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { afterConflictCleared } from "../stack-rebase.ts";
import { commit, conflictingEdits, IDENTITY, moveBlocker, pushFromElsewhere,stackedWorktree } from "../stacked-worktree.test.support.ts";
import { isMergedIn, mergeBaseIn } from "./merge-base-in.ts";

test("A11-150: a blocker's branch that moved is merged into the run's branch and pushed plainly: the run's own commit stays, and the blocker's new head is its second parent", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const ticketBefore = run(worktree, "rev-parse", "HEAD");
  const head = moveBlocker(origin, "one\ntwo\n");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.deepEqual(result, { ok: true, from: base.sha, to: head, moved: true, pushed: { from: ticketBefore, to: origin.head("ticket") } },
    "A11-153: the merge says which commit the run's branch moved from and to, as the remote now holds it");
  assert.equal(run(worktree, "rev-parse", "HEAD^1"), ticketBefore, "the run's own commit is the first parent");
  assert.equal(run(worktree, "rev-parse", "HEAD^2"), head, "the blocker's new head is merged in");
  assert.equal(origin.head("ticket"), run(worktree, "rev-parse", "HEAD"), "the run's own branch is pushed");
  assert.equal(origin.head("blocker"), head, "the blocker's branch is untouched by the run");
});

test("A11-150: a blocker's branch the run already has merges to nothing, and nothing is pushed", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.deepEqual(result, { ok: true, from: base.sha, to: base.sha, moved: false });
  assert.equal(run(worktree, "rev-parse", "HEAD"), before, "no merge commit is made");
  assert.equal(origin.head("ticket"), before, "and nothing is pushed");
});

test("A11-150: a merge that conflicts is aborted, names its files, and leaves the run's branch as it was", async () => {
  const stacked = stackedWorktree();
  const { run, git, worktree, base } = stacked;
  conflictingEdits(stacked);
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.deepEqual(result, { ok: false, reason: "conflicted in blocker.txt", conflict: ["blocker.txt"] });
  assert.equal(run(worktree, "rev-parse", "HEAD"), before, "the branch is untouched");
  assert.equal(run(worktree, "status", "--porcelain"), "", "no merge is left in progress");
});

test("A11-150: a push the remote refuses puts the run's branch back where it was before the merge", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  moveBlocker(origin, "one\ntwo\n");
  origin.refuse("refused by the test");
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.reason, /^was refused by the remote: /);
  assert.equal(run(worktree, "rev-parse", "HEAD"), before, "the branch is put back where it was");
});

test("#2059: a run's branch that the remote moved on is caught up first: the merge is made on the remote's head, so the other commit stays and the push is accepted", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const otherHead = pushFromElsewhere(origin);
  const head = moveBlocker(origin, "one\ntwo\n");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.ok ? result.pushed?.from : undefined, otherHead, "the merge was made on the remote's head, not the stale one");
  assert.equal(run(worktree, "rev-parse", "HEAD^1"), otherHead, "the other commit is the merge's first parent: nothing is overwritten");
  assert.equal(run(worktree, "rev-parse", "HEAD^2"), head, "the blocker's new head is merged in");
  assert.equal(origin.head("ticket"), run(worktree, "rev-parse", "HEAD"), "and pushed plainly");
});

test("A11-150: a run's branch that the remote moved on while the worktree holds a commit of its own is never overwritten: the push is refused and both commits stay", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const otherHead = pushFromElsewhere(origin);
  const local = commit({ run, cwd: worktree }, "local.txt", { text: "here\n", message: "ticket: not pushed" });
  moveBlocker(origin, "one\ntwo\n");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.reason, /^was refused by the remote: /, "a plain push is not a forced one");
  assert.equal(origin.head("ticket"), otherHead, "the other commit is still the branch's head");
  assert.equal(run(worktree, "rev-parse", "HEAD"), local, "and the worktree's own commit is put back, not dropped");
});

test("A11-150: a conflict a worker's round resolved by hand is cleared once its head is in the run's branch, and not before", async () => {
  const stacked = stackedWorktree();
  const { run, git, worktree, base } = stacked;
  const head = conflictingEdits(stacked);
  const record = { key: "NBF-1", repo: "agent-org", branch: "blocker", sha: base.sha, conflict: { head, files: ["blocker.txt"] } };
  const merged = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(merged.ok, false);
  assert.equal(await isMergedIn({ git, worktree, head }), false, "the head is not in the branch yet");
  assert.throws(() => run(worktree, ...IDENTITY, "merge", "--no-edit", "origin/blocker"), "its own merge conflicts too");
  writeFileSync(join(worktree, "blocker.txt"), "both\n");
  run(worktree, "add", "blocker.txt");
  run(worktree, ...IDENTITY, "commit", "-q", "--no-edit");
  run(worktree, "push", "-q", "origin", "HEAD:ticket");
  assert.equal(await isMergedIn({ git, worktree, head }), true, "the head is in the branch now");
  assert.deepEqual(afterConflictCleared(record), { key: "NBF-1", repo: "agent-org", branch: "blocker", sha: head }, "branched from that head, and no conflict is named");
});

test("A11-150: a merge with no git identity of its own is committed as the run's own last commit was", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  moveBlocker(origin, "one\ntwo\n");
  origin.forgetIdentity();
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(run(worktree, "log", "-1", "--format=%cn", "HEAD"), "t", "the merge commit keeps the committer of the run's own commit");
  assert.equal(run(worktree, "log", "-1", "--format=%ce", "HEAD"), "t@example.invalid", "and its email");
});

test("a blocker's branch that cannot be fetched is said, and nothing is merged or pushed", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base: { ...base, branch: "gone" } });
  assert.match(result.ok ? "" : result.reason, /^could not fetch gone: /);
  assert.deepEqual([run(worktree, "rev-parse", "HEAD"), origin.head("ticket")], [before, before]);
});
