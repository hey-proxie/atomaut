/**
 * no-token: none -- throwaway git repositories in temporary directories; nothing here reaches `gh` or `herdr`
 *
 * THE CONTRACT of the test host's stand-in git: what `cloneProjectTree` reads and writes, run against real git and against `memoryTreeGit`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "../lib/copied-repository-fixture.ts";
import { fixtureGit } from "../lib/git-fixture.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { cloneProjectTree, ProjectTreeRefusal } from "./test-host-project-tree.ts";
import type { Git } from "./test-host-project-tree.types.ts";
import { memoryTreeGit } from "./tree-git-memory.test.support.ts";

/** A plain folder, a checkout with a folder inside it, a committed file and a committed link, and a repository with no commit. */
type World = { git?: Git; plain: string; checkout: string; unborn: string };

const sources = copiedRepository("tree-git-contract-", (root) => {
  const [plain, checkout, unborn] = ["plain", "checkout", "unborn"].map((name) => join(root, name));
  for (const dir of [plain, checkout, unborn, join(checkout, "folder")]) mkdirSync(dir);
  writeFileSync(join(checkout, "committed.txt"), "first");
  symlinkSync("../committed.txt", join(checkout, "folder", "link"));
  fixtureGit(checkout, "init", "-q");
  fixtureGit(checkout, "add", "-A");
  fixtureGit(checkout, "commit", "-q", "-m", "first");
  fixtureGit(unborn, "init", "-q");
  return { plain, checkout, unborn };
});

const worlds: [string, () => World][] = [
  ["git", () => sources()],
  ["memory", () => {
    const [plain, checkout, unborn] = ["plain", "checkout", "unborn"].map((name) => tmpDir(`tree-git-memory-${name}-`));
    mkdirSync(join(checkout, "folder"));
    mkdirSync(join(checkout, ".git"));
    const git = memoryTreeGit({ [checkout]: { head: "a".repeat(40), files: { "committed.txt": "first" }, links: { "folder/link": "../committed.txt" } }, [unborn]: { head: null } });
    return { git, plain, checkout, unborn };
  }],
];

for (const [name, world] of worlds) casesFor(name, world);

function casesFor(name: string, world: () => World): void {
  test(`${name}: the clone holds the committed file and link`, () => {
    const { git, checkout } = world();
    const clone = cloneProjectTree(checkout, join(tmpDir("tree-git-clone-"), "tree"), git);
    assert.equal(readFileSync(join(clone, "folder", "link"), "utf8"), "first");
  });

  test(`${name}: what is not the top of a checkout with a commit is refused`, () => assertRefused(world()));
}

/**
 * A folder that is no repository, one that is not there, one inside a checkout, a `.git` and a repository with no commit are each refused.
 * @param world the git and the folders
 */
function assertRefused(world: World): void {
  const { git, plain, checkout, unborn } = world;
  for (const path of [plain, join(plain, "absent"), join(checkout, "folder"), join(checkout, ".git"), unborn]) {
    assert.throws(() => cloneProjectTree(path, join(tmpDir("tree-git-clone-"), "tree"), git), ProjectTreeRefusal, path);
  }
}
