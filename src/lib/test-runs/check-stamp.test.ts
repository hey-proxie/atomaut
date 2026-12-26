// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `check:changed` with stand-ins for everything that starts a program, over folders of files; nothing reaches `gh`, `herdr` or the network
/**
 * WHAT `check:changed` PASSED ON (HEY-137): the stamp is written when the whole run passed and removed when a stage failed. The tree git makes of a working copy is in `check-stamp-tree.e2e.test.ts`,
 * and the whole command over real git in `check-stamp-run.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../../../scripts/check-changed-program.ts";
import type { RunActs } from "../../../scripts/check-changed.types.ts";
import { filesOfTree } from "../git/memory-repository.test.support.ts";
import { readStamp, stampPathOf, stampRefusal } from "./check-stamp.ts";
import { temporaryDirectory } from "../temporary-fixture.ts";

/** A folder holding a note. */
function repository(): string {
  const root = temporaryDirectory("check-stamp-repo-");
  writeFileSync(join(root, "NOTES.md"), "one\n");
  return root;
}

const treeOf = (root: string): string => createHash("sha1").update(JSON.stringify([...filesOfTree(root)])).digest("hex");

/**
 * The acts of a run in which the typecheck ends with `typecheckExit`: nothing is planned over git, run or published.
 * @param typecheckExit the typecheck's exit status
 */
const actsEnding = (typecheckExit = 0): RunActs => ({
  plan: () => ({ base: "0".repeat(40), changed: [], lint: { kind: "files", files: [] }, tests: { kind: "selected", tests: [], unreached: [] }, suite: 0 }),
  tree: treeOf,
  execute: () => Promise.resolve({ stages: [{ name: "typecheck", status: typecheckExit, ms: 0 }], wallMs: 0 }),
  seed: () => {},
  publish: () => {},
});

const check = (argv: string[], root: string, acts: RunActs = actsEnding()): Promise<number> => main(argv, root, { acts });

test("a check with a failed stage removes the stamp an earlier run left", async () => {
  const root = repository();
  mkdirSync(join(root, "node_modules", ".cache", "check-changed"), { recursive: true });
  writeFileSync(stampPathOf(root), JSON.stringify({ tree: treeOf(root), at: 1 }));
  assert.equal(await check([], root, actsEnding(1)), 1);
  assert.equal(existsSync(stampPathOf(root)), false);
});

test("a run whose stages cannot start checked nothing, so it removes the stamp an earlier pass left and fails", async () => {
  const root = repository();
  assert.equal(await check([], root), 0);
  assert.ok(readStamp(root));
  await assert.rejects(check([], root, { ...actsEnding(), execute: () => Promise.reject(new Error("no temporary directory")) }));
  assert.equal(existsSync(stampPathOf(root)), false);
});

test("--plan runs nothing: it writes no stamp and leaves the one that is there", async () => {
  const root = repository();
  assert.equal(await check(["--plan"], root), 0);
  assert.equal(existsSync(stampPathOf(root)), false);
  assert.equal(await check([], root), 0);
  const stamp = readStamp(root);
  writeFileSync(join(root, "NOTES.md"), "two\n");
  assert.equal(await check(["--plan"], root), 0);
  assert.deepEqual(readStamp(root), stamp);
});

test("a run against a base the caller names writes no stamp: it may have checked nothing", async () => {
  const root = repository();
  assert.equal(await check(["--base", "HEAD"], root), 0);
  assert.equal(existsSync(stampPathOf(root)), false);
});

test("a stamp that cannot be parsed is no stamp", () => {
  const root = repository();
  mkdirSync(join(root, "node_modules", ".cache", "check-changed"), { recursive: true });
  for (const text of ["{", "null", JSON.stringify({ tree: 1, at: 1 })]) {
    writeFileSync(stampPathOf(root), text);
    assert.equal(readStamp(root), null, text);
  }
});

test("a push is refused without a stamp of its own tree, saying which of the two it is", () => {
  assert.match(stampRefusal(null, "abc") ?? "", /run `pnpm run check:changed` before you push: it has not passed on the commit you are pushing \(no stamp\)/);
  assert.match(stampRefusal({ tree: "def", at: 1 }, "abc") ?? "", /\(it last passed on another tree\)/);
  assert.equal(stampRefusal({ tree: "abc", at: 1 }, "abc"), null);
});

test("a file edited while the stages ran leaves no stamp: the tests that start after typecheck ran on the edit, not on the tree the run started on", async () => {
  const root = repository();
  const passing = actsEnding();
  const editing: RunActs = { ...passing, execute: (at, plan) => { writeFileSync(join(at, "NOTES.md"), "two\n"); return passing.execute(at, plan); } };
  assert.equal(await check([], root, editing), 0);
  assert.equal(existsSync(stampPathOf(root)), false);
});

/** A `treeOf` that answers the first time it is asked and fails after that. */
function treeOnce(): RunActs["tree"] {
  let isRead = false;
  return (root) => {
    if (isRead) throw new Error("git add failed");
    isRead = true;
    return treeOf(root);
  };
}

/** Run `check:changed` in `root` with `acts`, keeping in `said` what it says on `console.error`. */
async function checkSaying(root: string, acts: RunActs, said: string[]): Promise<number> {
  const { error } = console;
  try {
    console.error = (text: string) => void said.push(text);
    return await check([], root, acts);
  } finally {
    console.error = error;
  }
}

test("a tree that can no longer be made once the stages ended leaves no stamp, and does not say the files changed", async () => {
  const root = repository();
  const said: string[] = [];
  assert.equal(await checkSaying(root, { ...actsEnding(), tree: treeOnce() }, said), 0);
  assert.equal(existsSync(stampPathOf(root)), false);
  assert.equal(said.some((line) => line.includes("files changed")), false);
});

test("a tree that cannot be made still runs the check, and removes the stamp an earlier pass left", async () => {
  const root = repository();
  assert.equal(await check([], root), 0);
  const acts = { ...actsEnding(), tree: (): string => { throw new Error("git add failed"); } };
  assert.equal(await check([], root, acts), 0);
  assert.equal(existsSync(stampPathOf(root)), false);
});
