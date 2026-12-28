import { buildHeldFixture, logLines, LONG_AFTER, pruneWorktrees, repositoryAt, scratchDirectory, seededRows, withRemoved } from "./prune-worktrees-fixture.ts";

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { claimRefusal, DETACHED_TREE, nestedWorktrees, recordRemoval, REMOVAL_LOG_ENV, removalLogPath, rowCandidates, rowsClosed, worktreeBranch } from "../../worktree/worktree-removal.ts";
import type { StatedRefusal } from "./owner-holds.types.ts";

afterEach(() => forgetActivation());

test("#2782 DONE-WHEN 3: an UNSTAMPED tree whose row still carries a session label is REFUSED, and the delivered tree beside it is still removed", () => {
  const { root, delivered, unstamped } = buildHeldFixture();
  const log = join(root, "..", `removal-${Date.now()}.log`);
  withRemoved([root, log], () => {
    seededRows({ 1908: { labels: ["in-progress", "session:worker-1908"] }, 1948: { labels: [] } });
    const report = pruneWorktrees(root, { now: LONG_AFTER(), claim: (tree) => claimRefusal(tree),
      record: (line) => recordRemoval(line, { env: { [REMOVAL_LOG_ENV]: log } }) });
    assert.ok(report.held.some((r) => r.path === unstamped && /still carries session:worker-1908/.test(r.reason)),
      "the row's claim is the source of truth: #2020's owner-file check answered `unstamped`, which it reads as nobody's");
    assert.ok(existsSync(unstamped), "and the tree is still on disk");
    assert.ok(report.removed.some((r) => r.path === delivered), "an unclaimed row's delivered tree must still be removed");
    assert.equal(logLines(log).some((entry) => entry.path === unstamped), false, "a refused tree is not a removal, so it writes no removal line");
  });
});

test("#2782: a row the prune could not READ refuses the tree -- it never reads as unclaimed", () => {
  const { root, delivered } = buildHeldFixture();
  withRemoved([root], () => {
    seededRows({ 1908: { labels: [] } });
    const report = pruneWorktrees(root, { now: LONG_AFTER(), claim: (tree) => claimRefusal(tree) });
    assert.ok(report.held.some((r) => r.path === delivered && /claim could not be read/.test(r.reason)));
    assert.ok(existsSync(delivered));
  });
});

test("#2782 DONE-WHEN 1: a removal writes `removing` BEFORE the delete and `removed` after, naming the tree, branch, caller and owner file", () => {
  const { root, delivered } = buildHeldFixture();
  const log = join(root, "..", `removal-${Date.now()}-b.log`);
  withRemoved([root, log], () => {
    const seenBeforeDelete: string[] = [];
    pruneWorktrees(root, { now: LONG_AFTER(),
      record: (line) => recordRemoval(line, { env: { [REMOVAL_LOG_ENV]: log } }),
      remove: (path) => {
        seenBeforeDelete.push(...logLines(log).map((entry) => entry.event));
        repositoryAt(root).git.removeTree(path);
      } });
    const mine = logLines(log).filter((entry) => entry.path === delivered);
    assert.deepEqual(mine.map((entry) => entry.event), ["removing", "removed"]);
    assert.deepEqual(seenBeforeDelete.includes("removing"), true, "the line exists when the delete begins, so a crash mid-delete is still a line");
    assert.equal(mine[0].owner, "worker-capture", "the owner file is read at the moment of removal, while it still exists");
    assert.equal(mine[0].branch, "agent/delivered-1948");
    assert.equal(mine[0].caller, "prune-worktrees.ts");
    assert.match(mine[0].reason, /merged, clean, inactive and not held/);
  });
});

test("#2782: a log that cannot be written REFUSES the removal -- a delete nobody can see is the defect", () => {
  const { root, delivered } = buildHeldFixture();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { now: LONG_AFTER(), record: () => { throw new Error("ENOSPC"); } });
    assert.ok(existsSync(delivered), "nothing was deleted");
    assert.ok(report.held.some((r) => r.path === delivered && /removal log could not be written/.test(r.reason)));
    assert.equal(report.removed.length, 0);
  });
});

test("#2782: the DRY RUN reads the same claim and writes no removal line", () => {
  const { root, unstamped } = buildHeldFixture();
  withRemoved([root], () => {
    const lines: unknown[] = [];
    seededRows({ 1908: { labels: ["session:worker-1908"] }, 1948: { labels: [] } });
    const report = pruneWorktrees(root, { now: LONG_AFTER(), dryRun: true, claim: (tree) => claimRefusal(tree),
      record: (line) => { lines.push(line); } });
    assert.ok(report.held.some((r) => r.path === unstamped), "the listing is the tool's own answer, claim included");
    assert.deepEqual(lines, [], "nothing was removed, so nothing is logged as removed");
  });
});

test("rowCandidates reads the row off every spelling this repo has used, and off nothing else", () => {
  assert.deepEqual(rowCandidates({ path: "/r/wt-2623", branch: "agent/2623-followup-walkscope-treewide" }), [2623],
    "the prefix spelling wt-2623 actually had, and the directory, name ONE row between them");
  assert.deepEqual(rowCandidates({ path: "/r/wt-2782", branch: "agent/a-claimed-row-s-2782" }), [2782]);
  assert.deepEqual(rowCandidates({ path: "/r/wt-100", branch: "agent/other-200" }).toSorted((a, b) => a - b), [100, 200],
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
  assert.deepEqual(closed.asked.toSorted((a, b) => a - b), [20, 20, 21], "and each row is read");
});

test("#3850: rowsClosed is FALSE for an open row, a row that cannot be read, and a tree that names no row", () => {
  seededRows({ 30: { state: "CLOSED", labels: [] }, 31: { labels: [] } });
  const open = rowsClosed({ path: "/r/wt-30", branch: "agent/other-31" });
  assert.equal(open.closed, false);
  assert.match((open as StatedRefusal).reason, /row #31 is open/, "one open row among closed ones keeps the tree");
  const unreadable = rowsClosed({ path: "/r/wt-32", branch: null });
  assert.equal(unreadable.closed, false);
  assert.match((unreadable as StatedRefusal).reason, /row #32 could not be read/, "could not ask is never closed");
  const none = seededRows({});
  const standing = rowsClosed({ path: "/r/role-engineer", branch: "dispatcher/merge" });
  assert.equal(standing.closed, false);
  assert.match((standing as StatedRefusal).reason, /names no row/);
  assert.deepEqual(none.asked, [], "a tree naming no row costs no API call");
});

test("claimRefusal REFUSES a tree whose open row carries a session label -- the copy in .a11y-owner is not consulted", () => {
  const { asked } = seededRows({ 2623: { labels: ["in-progress", "session:worker-2623"] } });
  const refusal = claimRefusal({ path: "/r/wt-2623", branch: null });
  assert.equal(refusal.refused, true);
  assert.match((refusal as StatedRefusal).reason, /row #2623, which still carries session:worker-2623/);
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
  assert.match((refusal as StatedRefusal).reason, /claim could not be read.*unanswered question/s);
  const none = seededRows({});
  assert.deepEqual(claimRefusal({ path: "/r/role-x", branch: null }), { refused: false });
  assert.deepEqual(none.asked, [], "a standing tree spends no API call");
});

test("recordRemoval appends one JSON line naming the tree, the asker, the reason and the owner file's content", () => {
  const directory = scratchDirectory();
  withRemoved([directory], () => {
    const tree = join(directory, "wt-2623");
    mkdirSync(tree);
    writeFileSync(join(tree, ".a11y-owner"), "worker-2623\n");
    const environment = { [REMOVAL_LOG_ENV]: join(directory, "logs", "worktree-removals") };
    recordRemoval({ path: tree, caller: "prune-worktrees.ts", reason: "merged", event: "removing", branch: "agent/x-2623" }, { env: environment });
    recordRemoval({ path: tree, branch: DETACHED_TREE, caller: "prune-worktrees.ts", reason: "merged", event: "removed" }, { env: environment });
    const lines = readFileSync(removalLogPath(environment), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(lines.length, 2, "appended, never overwritten");
    assert.deepEqual(lines.map((entry) => entry.event), ["removing", "removed"]);
    assert.equal(lines[0].owner, "worker-2623");
    assert.equal(lines[0].path, tree);
    assert.equal(lines[0].caller, "prune-worktrees.ts");
    assert.match(lines[0].at, /^\d{4}-\d{2}-\d{2}T/);
  });
});

test("recordRemoval THROWS when the line cannot be written, so the caller can refuse the delete", () => {
  const directory = scratchDirectory();
  withRemoved([directory], () => {
    assert.throws(() => recordRemoval({ path: "/r/wt-1", branch: DETACHED_TREE, caller: "x", reason: "y", event: "removing" },
      { env: { [REMOVAL_LOG_ENV]: join(directory, "log") }, append: () => { throw new Error("ENOSPC"); } }), /ENOSPC/);
  });
});

test("nestedWorktrees finds a worktree at any depth a scratchpad nests it, skips node_modules, and worktreeBranch reads its branch", () => {
  const directory = scratchDirectory();
  withRemoved([directory], () => {
    const tree = join(directory, "scratchpad", "wt-2623");
    const gitdir = join(directory, "gitdirs", "wt-2623");
    mkdirSync(tree, { recursive: true });
    mkdirSync(gitdir, { recursive: true });
    writeFileSync(join(tree, ".git"), `gitdir: ${gitdir}\n`);
    writeFileSync(join(gitdir, "HEAD"), "ref: refs/heads/agent/2623-followup\n");
    mkdirSync(join(directory, "scratchpad", "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(directory, "scratchpad", "node_modules", "pkg", ".git"), "gitdir: nowhere\n");
    mkdirSync(join(directory, "plain"), { recursive: true });
    assert.deepEqual(nestedWorktrees(directory), [tree], "the worktree is found; a `.git` under node_modules and a plain directory are not");
    assert.equal(worktreeBranch(tree), "agent/2623-followup");
    writeFileSync(join(gitdir, "HEAD"), "0123456789012345678901234567890123456789\n");
    assert.equal(worktreeBranch(tree), null, "a detached HEAD names no branch");
    assert.equal(worktreeBranch(join(directory, "plain")), null, "a directory that is not a worktree names none either");
  });
});
