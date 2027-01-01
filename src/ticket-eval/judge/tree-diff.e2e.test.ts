import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { treeDiff } from "./tree-diff.ts";

const root = mkdtempSync(join(tmpdir(), "tree-diff-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const filesIn = (folder: string): number => readdirSync(folder, { recursive: true }).length;

test("the diff holds what a builder changed, committed or not, and writes to neither folder", () => {
  const base = join(root, "base");
  const tree = join(root, "tree");
  mkdirSync(base);
  writeFileSync(join(base, ".gitignore"), "built/\n");
  writeFileSync(join(base, "kept.txt"), "before\n");
  writeFileSync(join(base, "gone.txt"), "going\n");
  writeFileSync(join(root, "secret.txt"), "outside-the-tree\n");
  fixtureGit(base, "init", "--quiet");
  fixtureGit(base, "add", "--all");
  fixtureGit(base, "commit", "--quiet", "--message", "the task");
  cpSync(base, tree, { recursive: true });
  writeFileSync(join(tree, "kept.txt"), "after\n");
  writeFileSync(join(tree, ".gitattributes"), "*.txt -diff\n");
  rmSync(join(tree, "gone.txt"));
  writeFileSync(join(tree, "new.txt"), "added\n");
  symlinkSync(join(root, "secret.txt"), join(tree, "link"));
  mkdirSync(join(tree, "built"));
  writeFileSync(join(tree, "built", "out.js"), "ignored-output\n");
  fixtureGit(tree, "commit", "--quiet", "--all", "--message", "the builder's own");
  const before = [filesIn(base), filesIn(tree)];

  const diff = treeDiff(base, tree);

  assert.match(diff, /^-before$/m);
  assert.match(diff, /^\+after$/m);
  assert.match(diff, /^-going$/m);
  assert.match(diff, /^\+added$/m);
  assert.match(diff, /^new file mode 120000$/m);
  assert.doesNotMatch(diff, /outside-the-tree|ignored-output|the builder's own/);
  assert.deepEqual([filesIn(base), filesIn(tree)], before);
});
