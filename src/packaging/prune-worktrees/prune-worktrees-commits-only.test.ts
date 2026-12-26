// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneWorktrees` here is handed its own `claim` and `rowsClosed`, so no `gh` is spawned.
/**
 * a11ign#4620 (incident #3846), agent-org#728: A DIRTY TREE IS REMOVED ONCE ITS WORK IS A REF THE PRUNE CAN READ BACK.
 *
 * The ruling: deleting another session's uncommitted work stays refused, and deleting a directory whose work is recoverable from a
 * ref is not "deleting work". So a tracked-clean tree whose HEAD reads back as its surviving branch is removable like a merged one,
 * and a tree with tracked edits is removable only after `refs/salvage/*` holds a commit carrying them. Each claim below is paired
 * with the control that makes it mean something: the same tree, one fact changed.
 *
 * Every tree is a folder of a primary held in memory (`worktree-git-memory.ts`). The salvage that is read back from real git, and the command itself,
 * are `prune-worktrees/*.e2e.test.ts`.
 * A `git stash create` that succeeds still omits intent-to-add entries, so pinning its commit would keep the tracked edit and lose their content.
 */
import { test, after } from "node:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testEach } from "../../lib/test-each.ts";
import type { PruneReport } from "../../prune-worktrees-program.ts";
import type { TreeLocation } from "./prune-worktrees-commits-only.types.ts";
import { BASE, OPEN, QUIET, REMOVE_BY_REF, UNWRITABLE_LOG, buildPrimary, committedTree, editedTree, formatDryRunReport, intentToAddTree, pruneWorktrees, salvageRefs, sha, stampWorktree, tree } from "../../prune-worktrees/prune-worktrees-fixture.ts";
import type { Primary } from "../../prune-worktrees/prune-worktrees-fixture.types.ts";
import assert from "node:assert/strict";

after(() => { rmSync(BASE, { recursive: true, force: true }); });

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : Number(a > b));
const refuses = () => { throw new Error("fatal: cannot remove a locked working tree (simulated)"); };
const claimed = () => ({ refused: true as const, reason: "row #1 still carries session:worker-x (stub)" });

test("#4620 SALVAGE CONTROL 1/4: a FAILED update-ref leaves the tree standing, the edit in it, and no ref", () => {
  const { primary, path } = editedTree("wt-edit-b", "one\nprecious edit\n");
  primary.repo.fail("createRef", new Error("simulated: cannot lock ref"));
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(path), "the tree stands");
  assert.equal(readFileSync(join(path, "app.txt"), "utf8"), "one\nprecious edit\n", "with its edit");
  assert.deepEqual(salvageRefs(primary), []);
  assert.deepEqual(report.dirty.map((r) => r.path), [path]);
  assert.match(report.dirty[0].reason ?? "", /could not be pinned under refs\/salvage\/ and read back \(simulated: cannot lock ref\)/);
});

/** The stderr `git stash create` fails with in the lock case: longer than the reason keeps, so only its first 200 characters are shown. */
const LOCK_STDERR = `fatal: simulated index lock ${"x".repeat(300)}`;

testEach("a failed `git stash create` names git's stderr in the reason, not only the command", [
  {
    name: "#4620 SALVAGE CONTROL 2b/4: a failed `git stash create` names git's stderr in the line, not only the command (first 200 characters)",
    arrange: () => editedTree("wt-edit-g", "one\nedit\n"),
    thrown: `${LOCK_STDERR}\n`,
    tail: `(${LOCK_STDERR.slice(0, 200)})`,
    check: () => {},
  },
  {
    name: "#4620 INTENT-TO-ADD CONTROL 1/2: a failed `git stash create` names the entries AND git's stderr in the reason",
    arrange: () => {
      const primary = buildPrimary();
      const { path } = intentToAddTree(primary, "wt-ita-b", 1);
      return { primary, path };
    },
    thrown: "error: Entry 'pkg/ita-1.txt' not uptodate. Cannot merge.\nCannot save the current worktree state\n",
    tail: "(error: Entry 'pkg/ita-1.txt' not uptodate. Cannot merge. Cannot save the current worktree state)",
    check: (reason: string) => {
      assert.match(reason, /holds 1 intent-to-add entry \(pkg\/ita-1\.txt\)/, reason);
    },
  },
], (scenario) => {
  const { primary, path } = scenario.arrange();
  primary.repo.fail("stashCreate", Object.assign(new Error("Command failed: git stash create"), { stderr: scenario.thrown }));
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(path), "the tree stands");
  const reason = report.dirty[0].reason ?? "";
  assert.ok(reason.endsWith(scenario.tail), reason);
  assert.ok(!reason.includes("Command failed"), "the command line is not what the reader is left with");
  scenario.check(reason);
});

test("#4620 SAME NAME: three dirty trees under different parents that share one basename are each salvaged to a ref of their own", () => {
  const primary = buildPrimary();
  const trees = ["a", "b", "c"].map((parent) => {
    const path = tree(primary, `${parent}/tree`);
    primary.repo.write(path, "app.txt", `one\nedit under ${parent}\n`);
    return { path, parent };
  });
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.dirty, [], `none is left DIRTY for sharing a name: ${JSON.stringify(report.dirty)}`);
  assert.deepEqual(report.removed.map((r) => r.path).toSorted(compareCodeUnits), trees.map((t) => t.path).toSorted(compareCodeUnits));
  const refs = salvageRefs(primary).map(([ref]) => ref);
  assert.equal(new Set(refs).size, 3, `three distinct salvage refs, got ${refs.join(", ")}`);
  for (const { path, parent } of trees) assertSalvagedEditOf(primary, report, { path, parent });
});

function assertSalvagedEditOf(primary: Primary, report: PruneReport, { path, parent }: TreeLocation) {
  const [ref] = report.removed.find((r) => r.path === path)?.salvaged ?? [];
  assert.ok(ref !== undefined, `${path} names a salvage ref`);
  assert.equal(primary.repo.fileAt(sha(primary, ref), "app.txt"), `one\nedit under ${parent}\n`, `${ref} carries ${parent}'s edit and no other tree's`);
}

test("#4620 SALVAGE CONTROL 3/4: untracked WORK is never salvaged -- the tree stays DIRTY before any ref is written", () => {
  const { primary, path } = editedTree("wt-edit-d", "one\nan edit\n");
  primary.repo.write(path, "notes.txt", "never added\n");
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(join(path, "notes.txt")));
  assert.deepEqual(salvageRefs(primary), [], "no ref for a tree git will refuse anyway, or an hourly run would leave one an hour");
  assert.match(report.dirty[0].reason ?? "", /untracked files the primary checkout does not ignore/);
});

test("#4620 SALVAGE CONTROL 4/4: untracked paths the primary IGNORES do not stop it (a tree cut before an ignore rule landed)", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-edit-e");
  mkdirSync(join(path, "node_modules"));
  writeFileSync(join(path, "node_modules", "pkg.js"), "x\n");
  primary.repo.untracked(path, "node_modules");
  primary.repo.write(path, "app.txt", "one\nan edit\n");
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed.map((r) => r.path), [path]);
  assert.equal(salvageRefs(primary).length, 1);
  assert.ok(!existsSync(path));
});

test("#4620 SALVAGE CONTROL: an edit made AFTER the salvage is not discarded -- the tree stands with it", () => {
  const { primary, path } = editedTree("wt-edit-h", "one\npinned edit\n");
  const stashCreate = (target: string) => {
    const made = primary.repo.git.stashCreate(target);
    primary.repo.write(path, "app.txt", "one\npinned edit\nand one typed since\n");
    return made;
  };
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF, git: { ...primary.repo.git, stashCreate } });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(path));
  assert.equal(readFileSync(join(path, "app.txt"), "utf8"), "one\npinned edit\nand one typed since\n", "the newer edit is still there");
  assert.match(report.dirty[0].reason ?? "", /the tree changed since its tracked edits were pinned/);
});

test("#4620 DETACHED: a detached tree with a tracked edit has its HEAD and its edit pinned, then goes", () => {
  const primary = buildPrimary();
  const path = committedTree(primary, "wt-detached-a");
  primary.repo.detach(path);
  primary.repo.write(path, "app.txt", "one\nedit on a detached head\n");
  const head = sha(primary, path);
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed.map((r) => r.path), [path]);
  assert.ok(!existsSync(path));
  const refs = salvageRefs(primary);
  const pinnedHead = refs.find(([name]) => /^refs\/salvage\/wt-detached-a-[0-9a-f]{8}-head-\d+$/.test(name));
  const pinnedEdit = refs.find(([name]) => /^refs\/salvage\/wt-detached-a-[0-9a-f]{8}-\d+$/.test(name));
  assert.equal(pinnedHead?.[1], head, "HEAD is pinned by name");
  assert.ok(pinnedEdit, "and so is the edit");
  assert.equal(primary.repo.parentOf(pinnedEdit![1]), head);
  assert.equal(primary.repo.fileAt(pinnedEdit![1], "app.txt"), "one\nedit on a detached head\n");
  assert.equal(report.removed[0].salvaged?.length, 2);
});

test("#4620 A REMOVAL GIT REFUSES leaves the tree DIRTY and its work in the ref -- the run goes on, and the next run finds a clean tree", () => {
  const { primary, path } = editedTree("wt-edit-f", "one\nstill here\n");
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF, remove: refuses });
  assert.deepEqual(report.removed, []);
  assert.match(report.dirty[0].reason ?? "", /git refused the removal \(fatal: cannot remove a locked working tree \(simulated\)\); its work stays at refs\/salvage\/wt-edit-f-/);
  const [[ref, commit]] = salvageRefs(primary);
  assert.equal(primary.repo.fileAt(commit, "app.txt"), "one\nstill here\n", "the edit is in the ref the report names");
  assert.ok(report.dirty[0].reason?.includes(ref));
  assert.ok(existsSync(path), "the tree stands");
});

test("#4620 SALVAGE IS IDEMPOTENT: a salvage whose removal could not be logged is not written twice by the next hour's run", () => {
  const { primary, path } = editedTree("wt-edit-g", "one\nlog disk full\n");
  const first = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF, record: UNWRITABLE_LOG });
  assert.deepEqual(first.removed, []);
  assert.deepEqual(first.held.map((r) => r.path), [path], "a delete nobody can see is refused (#2782)");
  assert.ok(existsSync(path));
  const written = salvageRefs(primary);
  assert.equal(written.length, 1, "the work was pinned before the refused removal");
  assert.equal(readFileSync(join(path, "app.txt"), "utf8"), "one\nlog disk full\n", "and the tree still has its edit: nothing is discarded before the log line");
  const second = pruneWorktrees(primary, { now: QUIET() + 5000, ...REMOVE_BY_REF, record: UNWRITABLE_LOG });
  assert.deepEqual(second.held.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), written, "same work, same ref: an hourly run does not make twenty-four a day");
  const third = pruneWorktrees(primary, { now: QUIET() + 10_000, ...REMOVE_BY_REF });
  assert.deepEqual(third.removed.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), written, "and the removal that finally ran used the ref that was already there");
  assert.deepEqual(third.removed[0].salvaged, [written[0][0]]);
});

test("#4620 ACTIVE: a tree with a tracked edit and git activity inside the window is neither salvaged nor removed", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-active-a");
  primary.repo.write(path, "app.txt", "one\nbeing typed right now\n");
  const report = pruneWorktrees(primary, { now: Date.now(), ...REMOVE_BY_REF });
  assert.deepEqual(report.active.map((r) => r.path), [path]);
  assert.deepEqual(report.removed, []);
  assert.deepEqual(salvageRefs(primary), [], "not salvaged");
  assert.ok(existsSync(path), "not removed");
  const later = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(later.removed.map((r) => r.path), [path]);
});

test("#4620 HELD: a stamped tree that delivered nothing is refused with its edit, whatever the refs would say", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-held-a");
  stampWorktree(path, "worker-still-here");
  primary.repo.write(path, "app.txt", "one\nthe session's work in progress\n");
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF, rowsClosed: OPEN });
  assert.deepEqual(report.held.map((r) => r.path), [path]);
  assert.match(report.held[0].reason, /stamped worker-still-here/);
  assert.deepEqual(salvageRefs(primary), []);
  assert.ok(existsSync(path));
});

test("#4620 RUNS: a tree holding runs/ records the primary does not is refused before any salvage", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-runs-a");
  mkdirSync(join(path, "runs"));
  writeFileSync(join(path, "runs", "board.json"), "{}\n");
  primary.repo.write(path, ".gitignore", "node_modules\n.a11y-owner\nruns\n");
  primary.repo.commit(path);
  primary.repo.write(path, "app.txt", "one\nand an edit\n");
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.records.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), []);
  assert.ok(existsSync(join(path, "runs", "board.json")));
});

test("#4620 THE ROW'S CLAIM comes before the salvage: a claimed tree is refused and no ref is left for it", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-claimed-a");
  primary.repo.write(path, "app.txt", "one\nclaimed\n");
  const report = pruneWorktrees(primary, { now: QUIET(), ...REMOVE_BY_REF, claim: claimed });
  assert.deepEqual(report.held.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), []);
  assert.ok(existsSync(path));
});

test("#4620 BUDGET: these removals share the run's limit and pause rather than adding to them", () => {
  const primary = buildPrimary();
  const paths = ["wt-budget-a", "wt-budget-b", "wt-budget-c"].map((name) => {
    const path = tree(primary, name);
    primary.repo.write(path, "app.txt", `one\n${name}\n`);
    return path;
  });
  const waited: number[] = [];
  const report = pruneWorktrees(primary, {
    now: QUIET(), ...REMOVE_BY_REF, maxRemovals: 2, pauseMs: 9, pause: (ms: number) => { waited.push(ms); },
  });
  assert.equal(report.removed.length, 2);
  assert.equal(report.unexamined, 1, "the third is left for the next run");
  assert.deepEqual(waited, [9], "two removals have one gap");
  assert.equal(paths.filter(existsSync).length, 1);
  assert.equal(salvageRefs(primary).length, 2, "and only the removed trees were salvaged");
});

test("#4620 DRY RUN: lists the tree as one that WOULD go, writes no ref, and removes nothing", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-dry-a");
  primary.repo.write(path, "app.txt", "one\ndry\n");
  const report = pruneWorktrees(primary, { now: QUIET(), dryRun: true, ...REMOVE_BY_REF });
  assert.deepEqual(report.removed.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), []);
  assert.ok(existsSync(path));
  assert.match(formatDryRunReport(report), /WOULD REMOVE 1 worktree\(s\)[^]*\[tracked changes would first be pinned under refs\/salvage\/\]/);
});

