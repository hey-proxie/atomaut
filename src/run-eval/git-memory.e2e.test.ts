// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- throwaway git repositories in temporary directories; nothing here reaches `gh`
/**
 * THE CONTRACT of the eval's stand-in git: `cloneAt` and the worker's diff, run against real git and against `memoryGit`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { readDiff } from "./diff-score.ts";
import { memoryGit } from "./git-memory.ts";
import { cloneAt } from "./sandbox.ts";
import type { MakeWorld, World } from "./git-memory.types.ts";

const BASE: Record<string, string> = { "a.ts": "one\n" };

const sources = copiedRepository("git-memory-contract-", (root) => {
  const source = join(root, "source");
  fixtureGit(root, "init", "--quiet", "--initial-branch=main", source);
  const commit = (text: string) => {
    writeFileSync(join(source, "a.ts"), text);
    fixtureGit(source, "add", "--all");
    fixtureGit(source, "commit", "--quiet", "-m", "c");
    return fixtureGit(source, "rev-parse", "HEAD").trim();
  };
  return { source, base: commit(BASE["a.ts"]), answer: commit("one\ntwo\n") };
});

const worlds: [string, MakeWorld][] = [
  ["git", () => ({ git: (commandArguments, cwd) => fixtureGit(cwd, ...commandArguments), ...sources() })],
  ["memory", () => ({ git: memoryGit({ ["a".repeat(40)]: BASE }), source: "source", base: "a".repeat(40) })],
];

for (const [name, world] of worlds) casesFor(name, world);

function casesFor(name: string, world: MakeWorld): void {
  test(`${name}: the clone holds the base commit's files and nothing after it`, () => {
    const root = cloned(world());
    const text = readFileSync(join(root, "a.ts"), "utf8");
    assert.equal(text, BASE["a.ts"]);
  });
  test(`${name}: a commit the source does not hold fails the clone`, () => {
    const missing: World = { ...world(), base: "f".repeat(40) };
    assert.throws(() => cloned(missing));
  });
  test(`${name}: an untouched tree has no diff, and a change and a new file are both in the diff once staged`, () => assertDiffs(world()));
}

/**
 * A clone of the base commit made by `cloneAt`, the calls the eval makes.
 * @param world the git, the source and the base commit
 */
function cloned(world: World): string {
  const { git, source, base } = world;
  const root = temporaryDirectory("git-memory-clone-");
  cloneAt(git, { source, sha: base, origin: join(root, "origin.git"), clone: join(root, "clone") });
  return join(root, "clone");
}

function assertDiffs(at: World): void {
  const tree = cloned(at);
  assert.equal(diffOf(at, tree), "");
  writeFileSync(join(tree, "a.ts"), "one\ntwo\n");
  writeFileSync(join(tree, "extra.ts"), "creep\n");
  assert.equal(at.git(["diff", "--cached", at.base], tree), "", "nothing staged yet");
  assert.deepEqual([...readDiff(diffOf(at, tree))], [["a.ts", ["+two"]], ["extra.ts", ["+creep"]]]);
}

/**
 * The worker's diff, as the eval takes it.
 * @param world the git and the base commit
 * @param tree the worker's tree
 */
function diffOf(world: World, tree: string): string {
  const { git, base } = world;
  git(["add", "--all"], tree);
  return git(["diff", "--cached", base], tree);
}
