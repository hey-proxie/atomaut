// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneWorktrees` here is handed its own `claim` and `rowsClosed`, and the one CLI run uses trees whose names carry no row number, so no `gh` is spawned; proven by running this file with `gh` shimmed to exit 4.
/**
 * a11ign#4620 (incident #3846), agent-org#728: A DIRTY TREE IS REMOVED ONCE ITS WORK IS A REF THE PRUNE CAN READ BACK.
 *
 * The ruling: deleting another session's uncommitted work stays refused, and deleting a directory whose work is recoverable from a
 * ref is not "deleting work". So a tracked-clean tree whose HEAD reads back as its surviving branch is removable like a merged one,
 * and a tree with tracked edits is removable only after `refs/salvage/*` holds a commit carrying them. Each claim below is paired
 * with the control that makes it mean something: the same tree, one fact changed.
 *
 * Every tree is a real git worktree under one disposable base made here and removed in `after`; none of them can reach this checkout.
 */
/**
 * The modules below resolve their project when they are imported, so the host is named before the `await import` lines, and only when the caller named none.
 * Every removal writes a line to a log, and a fixture must not write the host's log.
 * A `git stash create` that succeeds still omits intent-to-add entries, so pinning its commit would keep the tracked edit and lose their content.
 * The CLI's own `git status` rewrites an index it finds racily clean, which counts as activity, so the CLI case ages the files, runs `git status`, and only then edits.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testEach } from "./lib/test-each.ts";
import type { PruneReport } from "./prune-worktrees.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { ACTIVITY_WINDOW_MS, BASE, OPEN, PRUNE_CLI, QUIET, REMOVE_BY_REF, UNWRITABLE_LOG, buildPrimary, committedTree, editedTree, formatDryRunReport, formatAppliedReport, git, intentToAddTree, pruneWorktrees, realRun, salvageRefs, sha, stampWorktree, tree, type Primary } from "./prune-worktrees/prune-worktrees-fixture.ts";

after(() => { rmSync(BASE, { recursive: true, force: true }); });


test("#4620 SALVAGE: a tree with a tracked edit is removed only after refs/salvage/* holds a commit whose diff contains the edit", () => {
  const primary = buildPrimary();
  const path = committedTree(primary, "wt-edit-a");
  writeFileSync(join(path, "app.txt"), "one\nan edit nobody committed\n");
  const head = sha(path, "HEAD");
  const atRemoval: { refs: string[][], diff: string } = { refs: [], diff: "" };
  const report = pruneWorktrees(primary.root, {
    now: QUIET(), ...REMOVE_BY_REF,
    remove: (target: string, { run }: { run: typeof realRun }) => {
      atRemoval.refs = salvageRefs(primary);
      if (atRemoval.refs.length > 0) atRemoval.diff = git(primary.root, "diff", `${atRemoval.refs[0][1]}^`, atRemoval.refs[0][1]);
      run("git", ["worktree", "remove", target], { cwd: primary.root });
    },
  });
  assert.deepEqual(report.removed.map((r) => r.path), [path]);
  assert.ok(!existsSync(path));
  assert.equal(atRemoval.refs.length, 1, "exactly one salvage ref existed when the removal ran");
  assert.match(atRemoval.refs[0][0], /^refs\/salvage\/wt-edit-a-[0-9a-f]{8}-\d+$/);
  assert.match(atRemoval.diff, /\+an edit nobody committed/, "the salvaged commit's diff contains the edit");
  assert.equal(sha(primary.root, "refs/heads/agent/wt-edit-a"), head, "and the committed work is the surviving branch");
  assert.equal(sha(primary.root, `${atRemoval.refs[0][1]}^`), head, "the salvage commit sits on HEAD");
  assert.deepEqual(report.removed[0].salvaged, [atRemoval.refs[0][0]], "the report names the ref beside the tree it came from");
  assert.ok(formatAppliedReport(report).includes(`${path}  (agent/wt-edit-a)  [tracked changes salvaged to ${atRemoval.refs[0][0]}]`));
});

test("#4620 SALVAGE CONTROL 1/4: a FAILED update-ref leaves the tree standing, the edit in it, and no ref", () => {
  const { primary, path } = editedTree("wt-edit-b", "one\nprecious edit\n");
  const run = (cmd: string, args: string[], opts: { cwd: string }) => {
    if (args[0] === "update-ref") throw new Error("simulated: cannot lock ref");
    return realRun(cmd, args, opts);
  };
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF, run });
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
  const run = (cmd: string, args: string[], opts: { cwd: string }) => {
    if (args.includes("stash")) throw Object.assign(new Error("Command failed: git stash create"), { stderr: scenario.thrown });
    return realRun(cmd, args, opts);
  };
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF, run });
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
    writeFileSync(join(path, "app.txt"), `one\nedit under ${parent}\n`);
    return { path, parent };
  });
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.dirty, [], `none is left DIRTY for sharing a name: ${JSON.stringify(report.dirty)}`);
  assert.deepEqual(report.removed.map((r) => r.path).sort(), trees.map((t) => t.path).sort());
  const refs = salvageRefs(primary).map(([ref]) => ref);
  assert.equal(new Set(refs).size, 3, `three distinct salvage refs, got ${refs.join(", ")}`);
  for (const { path, parent } of trees) assertSalvagedEditOf(primary, report, { path, parent });
});

function assertSalvagedEditOf(primary: Primary, report: PruneReport, { path, parent }: { path: string, parent: string }) {
  const [ref] = report.removed.find((r) => r.path === path)?.salvaged ?? [];
  assert.ok(ref !== undefined, `${path} names a salvage ref`);
  assert.equal(git(primary.root, "show", `${ref}:app.txt`), `one\nedit under ${parent}\n`, `${ref} carries ${parent}'s edit and no other tree's`);
}

test("#4620 SALVAGE CONTROL 3/4: untracked WORK is never salvaged -- the tree stays DIRTY before any ref is written", () => {
  const { primary, path } = editedTree("wt-edit-d", "one\nan edit\n");
  writeFileSync(join(path, "notes.txt"), "never added\n");
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(join(path, "notes.txt")));
  assert.deepEqual(salvageRefs(primary), [], "no ref for a tree git will refuse anyway, or an hourly run would leave one an hour");
  assert.match(report.dirty[0].reason ?? "", /untracked files the primary checkout does not ignore/);
});

test("#4620 SALVAGE CONTROL 4/4: untracked paths the primary IGNORES do not stop it (a tree cut before an ignore rule landed)", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-edit-e");
  writeFileSync(join(path, ".gitignore"), "# stale\n");
  git(path, "update-index", "--assume-unchanged", ".gitignore");
  mkdirSync(join(path, "node_modules"));
  writeFileSync(join(path, "node_modules", "pkg.js"), "x\n");
  writeFileSync(join(path, "app.txt"), "one\nan edit\n");
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed.map((r) => r.path), [path]);
  assert.equal(salvageRefs(primary).length, 1);
  assert.ok(!existsSync(path));
});

test("#4620 SALVAGE CONTROL: an edit made AFTER the salvage is not discarded -- the tree stands with it", () => {
  const { primary, path } = editedTree("wt-edit-h", "one\npinned edit\n");
  const run = (cmd: string, args: string[], opts: { cwd: string }) => {
    const out = realRun(cmd, args, opts);
    if (args.includes("stash") && args.includes("create")) writeFileSync(join(path, "app.txt"), "one\npinned edit\nand one typed since\n");
    return out;
  };
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF, run });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(path));
  assert.equal(readFileSync(join(path, "app.txt"), "utf8"), "one\npinned edit\nand one typed since\n", "the newer edit is still there");
  assert.match(report.dirty[0].reason ?? "", /the tree changed since its tracked edits were pinned/);
});

test("#4620 DETACHED: a detached tree with a tracked edit has its HEAD and its edit pinned, then goes", () => {
  const primary = buildPrimary();
  const path = committedTree(primary, "wt-detached-a");
  git(path, "checkout", "--quiet", "--detach");
  writeFileSync(join(path, "app.txt"), "one\nedit on a detached head\n");
  const head = sha(path, "HEAD");
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed.map((r) => r.path), [path]);
  assert.ok(!existsSync(path));
  const refs = salvageRefs(primary);
  const pinnedHead = refs.find(([name]) => /^refs\/salvage\/wt-detached-a-[0-9a-f]{8}-head-\d+$/.test(name));
  const pinnedEdit = refs.find(([name]) => /^refs\/salvage\/wt-detached-a-[0-9a-f]{8}-\d+$/.test(name));
  assert.equal(pinnedHead?.[1], head, "HEAD is pinned by name");
  assert.ok(pinnedEdit, "and so is the edit");
  assert.match(git(primary.root, "diff", `${pinnedEdit![1]}^`, pinnedEdit![1]), /\+edit on a detached head/);
  assert.equal(report.removed[0].salvaged?.length, 2);
});

test("#4620 A REMOVAL GIT REFUSES leaves the tree DIRTY and its work in the ref -- the run goes on, and the next run finds a clean tree", () => {
  const { primary, path } = editedTree("wt-edit-f", "one\nstill here\n");
  const refuses = () => { throw new Error("fatal: cannot remove a locked working tree (simulated)"); };
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF, remove: refuses });
  assert.deepEqual(report.removed, []);
  assert.match(report.dirty[0].reason ?? "", /git refused the removal \(fatal: cannot remove a locked working tree \(simulated\)\); its work stays at refs\/salvage\/wt-edit-f-/);
  const [[ref, commit]] = salvageRefs(primary);
  assert.match(git(primary.root, "diff", `${commit}^`, commit), /\+still here/, "the edit is in the ref the report names");
  assert.ok(report.dirty[0].reason?.includes(ref));
  assert.ok(existsSync(path), "the tree stands");
});

test("#4620 SALVAGE IS IDEMPOTENT: a salvage whose removal could not be logged is not written twice by the next hour's run", () => {
  const { primary, path } = editedTree("wt-edit-g", "one\nlog disk full\n");
  const first = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF, record: UNWRITABLE_LOG });
  assert.deepEqual(first.removed, []);
  assert.deepEqual(first.held.map((r) => r.path), [path], "a delete nobody can see is refused (#2782)");
  assert.ok(existsSync(path));
  const written = salvageRefs(primary);
  assert.equal(written.length, 1, "the work was pinned before the refused removal");
  assert.equal(readFileSync(join(path, "app.txt"), "utf8"), "one\nlog disk full\n", "and the tree still has its edit: nothing is discarded before the log line");
  const second = pruneWorktrees(primary.root, { now: QUIET() + 5000, ...REMOVE_BY_REF, record: UNWRITABLE_LOG });
  assert.deepEqual(second.held.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), written, "same work, same ref: an hourly run does not make twenty-four a day");
  const third = pruneWorktrees(primary.root, { now: QUIET() + 10_000, ...REMOVE_BY_REF });
  assert.deepEqual(third.removed.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), written, "and the removal that finally ran used the ref that was already there");
  assert.deepEqual(third.removed[0].salvaged, [written[0][0]]);
});

test("#4620 ACTIVE: a tree with a tracked edit and git activity inside the window is neither salvaged nor removed", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-active-a");
  writeFileSync(join(path, "app.txt"), "one\nbeing typed right now\n");
  const report = pruneWorktrees(primary.root, { now: Date.now(), ...REMOVE_BY_REF });
  assert.deepEqual(report.active.map((r) => r.path), [path]);
  assert.deepEqual(report.removed, []);
  assert.deepEqual(salvageRefs(primary), [], "not salvaged");
  assert.ok(existsSync(path), "not removed");
  const later = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(later.removed.map((r) => r.path), [path]);
});

test("#4620 HELD: a stamped tree that delivered nothing is refused with its edit, whatever the refs would say", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-held-a");
  stampWorktree(path, "worker-still-here");
  writeFileSync(join(path, "app.txt"), "one\nthe session's work in progress\n");
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF, rowsClosed: OPEN });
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
  writeFileSync(join(path, ".gitignore"), "node_modules\n.a11y-owner\nruns\n");
  git(path, "add", ".gitignore");
  git(path, "commit", "-q", "-m", "ignore runs");
  writeFileSync(join(path, "app.txt"), "one\nand an edit\n");
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.records.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), []);
  assert.ok(existsSync(join(path, "runs", "board.json")));
});

test("#4620 THE ROW'S CLAIM comes before the salvage: a claimed tree is refused and no ref is left for it", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-claimed-a");
  writeFileSync(join(path, "app.txt"), "one\nclaimed\n");
  const claimed = () => ({ refused: true as const, reason: "row #1 still carries session:worker-x (stub)" });
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF, claim: claimed });
  assert.deepEqual(report.held.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), []);
  assert.ok(existsSync(path));
});

test("#4620 BUDGET: these removals share the run's limit and pause rather than adding to them", () => {
  const primary = buildPrimary();
  const paths = ["wt-budget-a", "wt-budget-b", "wt-budget-c"].map((name) => {
    const path = tree(primary, name);
    writeFileSync(join(path, "app.txt"), `one\n${name}\n`);
    return path;
  });
  const waited: number[] = [];
  const report = pruneWorktrees(primary.root, {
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
  writeFileSync(join(path, "app.txt"), "one\ndry\n");
  const report = pruneWorktrees(primary.root, { now: QUIET(), dryRun: true, ...REMOVE_BY_REF });
  assert.deepEqual(report.removed.map((r) => r.path), [path]);
  assert.deepEqual(salvageRefs(primary), []);
  assert.ok(existsSync(path));
  assert.match(formatDryRunReport(report), /WOULD REMOVE 1 worktree\(s\)[^]*\[tracked changes would first be pinned under refs\/salvage\/\]/);
});

test("#4620 THE CLI is the run: `--apply` salvages a tracked edit, removes the tree and prints the ref beside it", () => {
  const primary = buildPrimary();
  const path = tree(primary, "wt-cli-a");
  const ago = (windows: number) => new Date(Date.now() - windows * ACTIVITY_WINDOW_MS).toISOString();
  const gitdir = git(path, "rev-parse", "--absolute-git-dir").trim();
  execFileSync("touch", ["-d", ago(3), join(path, "app.txt"), join(path, ".gitignore")]);
  git(path, "status", "--short");
  for (const file of ["index", "HEAD", "logs/HEAD"]) execFileSync("touch", ["-d", ago(2), join(gitdir, file)]);
  writeFileSync(join(path, "app.txt"), "one\nedit for the CLI\n");
  const stdout = execFileSync(process.execPath, [PRUNE_CLI, primary.root, "--apply"],
    { env: { ...sandboxGitEnv(), ATOMAUT_HOST: process.env.ATOMAUT_HOST }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const refs = salvageRefs(primary);
  assert.equal(refs.length, 1, stdout);
  assert.ok(!existsSync(path), stdout);
  assert.ok(stdout.includes(`${path}  (agent/wt-cli-a)  [tracked changes salvaged to ${refs[0][0]}]`), stdout);
  assert.match(git(primary.root, "diff", `${refs[0][1]}^`, refs[0][1]), /\+edit for the CLI/);
});
