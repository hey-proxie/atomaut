import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import type { Reading, TaskFolders } from "./judge.types.ts";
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

const taskTree = (name: string, files: Readonly<Record<string, string>>): TaskFolders => {
  const base = join(root, name, "base");
  mkdirSync(base, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(base, file), text);
  fixtureGit(base, "init", "--quiet");
  fixtureGit(base, "add", "--all");
  fixtureGit(base, "commit", "--quiet", "--message", "the task");
  return { base, tree: join(root, name, "tree") };
};

const repositoryIn = (folder: string): void => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "f.txt"), "first\n");
  fixtureGit(folder, "init", "--quiet");
  fixtureGit(folder, "add", "--all");
  fixtureGit(folder, "commit", "--quiet", "--message", "nested");
};

test("work inside a repository of the builder's own is read as files, and a pipe is not read at all", () => {
  const { base, tree } = taskTree("nested", { "kept.txt": "kept\n" });
  cpSync(base, tree, { recursive: true });
  repositoryIn(join(tree, "committed"));
  mkdirSync(join(tree, "unborn"));
  fixtureGit(join(tree, "unborn"), "init", "--quiet");
  writeFileSync(join(tree, "unborn", "work.txt"), "unborn-work\n");
  execFileSync("mkfifo", [join(tree, ".gitignore")]);

  const diff = treeDiff(base, tree);

  assert.match(diff, /^\+first$/m);
  assert.match(diff, /^\+unborn-work$/m);
  assert.doesNotMatch(diff, /Subproject/);
});

test("a submodule of the task runs no filter the builder set in it, and its files are read", () => {
  const { base, tree } = taskTree("submodule", { "kept.txt": "kept\n" });
  repositoryIn(join(base, "sub"));
  fixtureGit(base, "add", "sub");
  fixtureGit(base, "commit", "--quiet", "--message", "with a submodule");
  cpSync(base, tree, { recursive: true });
  const ran = join(root, "submodule", "ran");
  fixtureGit(join(tree, "sub"), "config", "filter.z.clean", `touch ${ran}; cat`);
  writeFileSync(join(tree, "sub", ".gitattributes"), "* filter=z\n");
  writeFileSync(join(tree, "sub", "f.txt"), "second\n");

  const diff = treeDiff(base, tree);

  assert.equal(existsSync(ran), false);
  assert.match(diff, /^\+second$/m);
});

test("no attribute of the builder's changes what is read, and no ignore file of the user's drops a file", () => {
  const { base, tree } = taskTree("attributes", { "a.js": "one\n" });
  cpSync(base, tree, { recursive: true });
  writeFileSync(join(tree, ".gitattributes"), "*.js ident text eol=lf working-tree-encoding=nonsense\n");
  writeFileSync(join(tree, "a.js"), "$Id: hidden-payload $\r\n");
  const config = join(root, "attributes", "config");
  mkdirSync(join(config, "git"), { recursive: true });
  writeFileSync(join(config, "git", "ignore"), "*.js\nnew.js\n");
  writeFileSync(join(tree, "new.js"), "user-ignored\n");
  const diff = underUserConfig(config, () => treeDiff(base, tree));

  assert.match(diff, /^\+\$Id: hidden-payload \$\r$/m);
  assert.match(diff, /^\+user-ignored$/m);
});

/** Runs `read` with `config` as the user's configuration folder. */
function underUserConfig(config: string, read: Reading): string {
  const before = process.env.XDG_CONFIG_HOME;
  return restoring(before, config, read);
}

function restoring(before: string | undefined, config: string, read: Reading): string {
  try {
    process.env.XDG_CONFIG_HOME = config;
    return read();
  } finally {
    restoreUserConfig(before);
  }
}

function restoreUserConfig(before: string | undefined): void {
  if (before === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = before;
}
