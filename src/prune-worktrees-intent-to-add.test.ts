// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneWorktrees` here is handed its own `claim` and `rowsClosed`, and the one CLI run uses trees whose names carry no row number, so no `gh` is spawned; proven by running this file with `gh` shimmed to exit 4.
/**
 * a11ign#4620: a tree holding `git add -N` entries is refused before any ref is written, and a `git stash create` that prints a commit does not change that.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { BASE, QUIET, REMOVE_BY_REF, buildPrimary, git, intentToAddTree, pruneWorktrees, realRun, salvageRefs, sha } from "./prune-worktrees/prune-worktrees-fixture.ts";

after(() => { rmSync(BASE, { recursive: true, force: true }); });

test("#4620 INTENT-TO-ADD: a tree holding `git add -N` entries is refused before any ref is written, naming the first entries and a count", () => {
  const primary = buildPrimary();
  const { path } = intentToAddTree(primary, "wt-ita-a", 5);
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(path), "the tree stands");
  assert.equal(readFileSync(join(path, "app.txt"), "utf8"), "one\nan edit\n", "with its edit");
  assert.deepEqual(salvageRefs(primary), [], "no ref for a tree that is refused");
  assert.deepEqual(report.dirty.map((r) => r.path), [path]);
  const reason = report.dirty[0].reason ?? "";
  assert.match(reason, /holds 5 intent-to-add entries \(pkg\/ita-1\.txt, pkg\/ita-2\.txt, pkg\/ita-3\.txt and 2 more\)/, reason);
  assert.ok(!reason.includes("pkg/ita-4.txt"), "only the first few are named");
});

test("#4620 INTENT-TO-ADD CONTROL 2/2: a `git stash create` that DOES print a commit still refuses, and writes no ref for a detached head", () => {
  const primary = buildPrimary();
  const path = intentToAddTree(primary, "wt-ita-c", 1).path;
  git(path, "checkout", "--quiet", "--detach");
  const run = (cmd: string, args: string[], opts: { cwd: string }) => {
    if (args.includes("stash")) return `${sha(path, "HEAD")}\n`;
    return realRun(cmd, args, opts);
  };
  const report = pruneWorktrees(primary.root, { now: QUIET(), ...REMOVE_BY_REF, run });
  assert.deepEqual(report.removed, []);
  assert.ok(existsSync(path), "the tree stands");
  assert.deepEqual(salvageRefs(primary), [], "neither the head nor the edit is pinned for a refused tree");
  assert.match(report.dirty[0].reason ?? "", /holds 1 intent-to-add entry \(pkg\/ita-1\.txt\)/);
});
