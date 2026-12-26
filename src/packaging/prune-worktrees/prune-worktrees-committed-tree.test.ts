// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneWorktrees` here is handed its own `claim` and `rowsClosed`, so no `gh` is spawned.
/**
 * a11ign#4620: a tracked-clean tree whose commits sit on a surviving branch is removed, and the branch still names the same commit; the control for each claim is the same tree with one fact changed.
 */
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { after, test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { BASE, NOBODY_CLAIMS, OPEN, QUIET, REMOVE_BY_REF, SALVAGE_REF_PREFIX, buildPrimary, committedTree, editedTree, formatAppliedReport, pruneWorktrees, salvageRefs, sha } from "../../prune-worktrees/prune-worktrees-fixture.ts";
import type { Primary } from "../../prune-worktrees/prune-worktrees-fixture.types.ts";

after(() => { rmSync(BASE, { recursive: true, force: true }); });

test("#4620 COMMITS: a tracked-clean tree with commits on a surviving branch is removed, and the branch still resolves to the same sha", () => {
  const primary = buildPrimary();
  const path = committedTree(primary, "wt-commits-a");
  const head = sha(primary, path);
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed.map((r) => r.path), [path]);
  assert.deepEqual(report.dirty, []);
  assert.ok(!existsSync(path), "the directory is gone");
  assert.equal(sha(primary, "refs/heads/agent/wt-commits-a"), head, "and the work is still a ref, at the same sha");
  assert.equal(primary.repo.fileAt(head, "work.txt"), "real work in wt-commits-a\n");
  assert.deepEqual(salvageRefs(primary), [], "nothing was salvaged: there was nothing uncommitted");
  assert.match(formatAppliedReport(report), /its commits stay on branch agent\/wt-commits-a at /);
});

test("#4620 COMMITS CONTROL 1/3: the same tree stays DIRTY when the caller did not ask for removal by ref (today's reading)", () => {
  const primary = buildPrimary();
  const path = committedTree(primary, "wt-commits-b");
  const report = pruneWorktrees(primary, { now: QUIET(), claim: NOBODY_CLAIMS, rowsClosed: OPEN });
  assert.deepEqual(report.dirty.map((r) => r.path), [path]);
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(path));
});

test("#4620 COMMITS CONTROL 2/3: the same tree on a branch whose ref is MISSING stays DIRTY, and nothing is written", () => {
  const primary = buildPrimary();
  const path = committedTree(primary, "wt-commits-c");
  primary.repo.deleteRef("refs/heads/agent/wt-commits-c");
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed, [], "a tree whose commits no ref names is not removed");
  assert.ok(existsSync(path), "the directory stands");
  assert.deepEqual(report.dirty.map((r) => r.path), [path]);
  assert.match(report.dirty[0].reason ?? "", /HEAD does not resolve to a commit/);
  assert.deepEqual(salvageRefs(primary), []);
});

testEach("#4620 COMMITS CONTROL 2b/3: a branch ref that reads back as a DIFFERENT commit than HEAD is not the work's ref either", [
  {
    name: "branch ref reads back as another commit",
    arrange: () => {
      const primary = buildPrimary();
      return { primary, path: committedTree(primary, "wt-commits-e") };
    },
    git: (primary: Primary) => ({ ...primary.repo.git, commitOfRef: (rev: string) =>
      rev === "refs/heads/agent/wt-commits-e" ? primary.tip : primary.repo.git.commitOfRef(rev) }),
    reason: /refs\/heads\/agent\/wt-commits-e reads [0-9a-f]{12}, not HEAD [0-9a-f]{12}/,
  },
  {
    name: "salvage ref reads back as another commit",
    arrange: () => editedTree("wt-edit-c", "one\nanother edit\n"),
    git: (primary: Primary) => ({ ...primary.repo.git, commitOfRef: (rev: string) =>
      rev.startsWith(SALVAGE_REF_PREFIX) ? primary.tip : primary.repo.git.commitOfRef(rev) }),
    reason: /reads back as .*, not /,
  },
], (scenario) => {
  const { primary, path } = scenario.arrange();
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF, git: scenario.git(primary) });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(path));
  assert.match(report.dirty[0].reason ?? "", scenario.reason);
});

test("#4620 COMMITS CONTROL 3/3: a DETACHED tree whose commits no ref holds stays DIRTY (only its edits are pinned, never its history)", () => {
  const primary = buildPrimary();
  const path = committedTree(primary, "wt-commits-d");
  primary.repo.detach(path);
  primary.repo.deleteRef("refs/heads/agent/wt-commits-d");
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(path));
  assert.match(report.dirty[0].reason ?? "", /detached at .* and no ref holds it/);
});
