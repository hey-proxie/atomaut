/**
 * The command as a person runs it, applying: `--apply` reaches the run, and salvages a tracked edit before it removes the tree.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the trees' names carry no row number, so no claim is read from GitHub.
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SALVAGE_REF_PREFIX } from "../prune-worktrees-program.ts";
import { addTree, ageTree, buildPrimary, git, runCli } from "./prune-worktrees-e2e-fixture.ts";

test("#669 MUTATION DIRECTION: `--apply` reaches dryRun -- the heading is `removed`, the word the listing may never print", () => {
  const { root } = buildPrimary();
  addTree(root, "wt-applied");
  const { status, stdout } = runCli(root, "--apply");
  assert.equal(status, 0);
  assert.match(stdout, /^removed \d+ worktree\(s\):/,
    "with --apply the heading must be `removed`; if it still says WOULD REMOVE the flag never reached dryRun");
  assert.ok(!stdout.includes("WOULD REMOVE"), "a mutating run must never print the listing's wording");
});

test("#4620 THE CLI is the run: `--apply` salvages a tracked edit, removes the tree and prints the ref beside it", () => {
  const { root } = buildPrimary();
  const path = addTree(root, "wt-cli-a");
  ageTree(path, ["app.txt", ".gitignore"]);
  writeFileSync(join(path, "app.txt"), "one\nedit for the CLI\n");
  const { stdout } = runCli(root, "--apply");
  const refs = git(root, "for-each-ref", "--format=%(refname) %(objectname)", SALVAGE_REF_PREFIX).split("\n").filter((line) => line !== "").map((line) => line.split(" "));
  assert.equal(refs.length, 1, stdout);
  assert.ok(!existsSync(path), stdout);
  assert.ok(stdout.includes(`${path}  (agent/wt-cli-a)  [tracked changes salvaged to ${refs[0][0]}]`), stdout);
  assert.match(git(root, "diff", `${refs[0][1]}^`, refs[0][1]), /\+edit for the CLI/);
});
