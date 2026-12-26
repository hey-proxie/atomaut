/**
 * #4620 against real git: a dirty tree is salvaged to a ref that is read back, and only then removed.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the prune here is handed its own `claim` and `rowsClosed`, so no `gh` is spawned.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { formatAppliedReport, pruneWorktrees, SALVAGE_REF_PREFIX } from "../prune-worktrees-program.ts";
import { addTree, buildPrimary, commitFile, git, QUIET, sha } from "./prune-worktrees-e2e-fixture.ts";
import type { AtRemoval, RemovalGitArgument } from "./prune-worktrees-salvage.types.ts";

const NOBODY_CLAIMS = () => ({ refused: false as const });
const OPEN = () => ({ closed: false as const, reason: "row is open, so the stamp is not stale (stub)" });
const REMOVE_BY_REF = { removeByRef: true, claim: NOBODY_CLAIMS, rowsClosed: OPEN, pause: () => {} };

const salvageRefs = (root: string) =>
  git(root, "for-each-ref", "--format=%(refname) %(objectname)", SALVAGE_REF_PREFIX).split("\n").filter((line) => line !== "").map((line) => line.split(" "));

test("#4620 SALVAGE: a tree with a tracked edit is removed only after refs/salvage/* holds a commit whose diff contains the edit", () => {
  const { root } = buildPrimary();
  const path = addTree(root, "wt-edit-a");
  commitFile(path, "work.txt");
  writeFileSync(join(path, "app.txt"), "one\nan edit nobody committed\n");
  const head = sha(path, "HEAD");
  const atRemoval: AtRemoval = { refs: [], diff: "" };
  const report = pruneWorktrees(root, {
    now: QUIET(), ...REMOVE_BY_REF,
    remove: (target: string, { git: asked }: RemovalGitArgument) => {
      atRemoval.refs = salvageRefs(root);
      if (atRemoval.refs.length > 0) atRemoval.diff = git(root, "diff", `${atRemoval.refs[0][1]}^`, atRemoval.refs[0][1]);
      asked.removeTree(target);
    },
  });
  assert.deepEqual(report.removed.map((r) => r.path), [path]);
  assert.ok(!existsSync(path));
  assert.equal(atRemoval.refs.length, 1, "exactly one salvage ref existed when the removal ran");
  assert.match(atRemoval.refs[0][0], /^refs\/salvage\/wt-edit-a-[0-9a-f]{8}-\d+$/);
  assert.match(atRemoval.diff, /\+an edit nobody committed/, "the salvaged commit's diff contains the edit");
  assert.equal(sha(root, "refs/heads/agent/wt-edit-a"), head, "and the committed work is the surviving branch");
  assert.equal(sha(root, `${atRemoval.refs[0][1]}^`), head, "the salvage commit sits on HEAD");
  assert.deepEqual(report.removed[0].salvaged, [atRemoval.refs[0][0]], "the report names the ref beside the tree it came from");
  assert.ok(formatAppliedReport(report).includes(`${path}  (agent/wt-edit-a)  [tracked changes salvaged to ${atRemoval.refs[0][0]}]`));
});
