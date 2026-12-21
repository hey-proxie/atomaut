// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git`, and `check:changed` itself, over repositories this file makes in temporary directories; nothing reaches `gh`, `herdr` or the network
/**
 * WHAT `check:changed` PASSED ON (HEY-137): the tree of the working copy as it would be committed, stamped when the whole run passed and removed when a stage failed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../../scripts/check-changed.ts";
import { gitOutput, readStamp, stampPathOf, stampRefusal, treeOfWorkingCopy } from "./check-stamp.ts";
import { tmpDir } from "./tmp-fixture.ts";

const commit = (root: string): void => {
  gitOutput(root, ["add", "-A"]);
  gitOutput(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "c"]);
};
const headTree = (root: string): string => gitOutput(root, ["rev-parse", "HEAD^{tree}"]);

/** A repository on `main` with one commit: a manifest whose `typecheck` ends with `typecheckExit`, a `.gitignore`, and a note. */
function repository(typecheckExit = 0): string {
  const root = tmpDir("check-stamp-repo-");
  gitOutput(root, ["init", "-q", "-b", "main"]);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", scripts: { typecheck: `exit ${typecheckExit}`, "check:changed": "true" } }));
  writeFileSync(join(root, ".gitignore"), "node_modules/\n*.log\n");
  writeFileSync(join(root, "NOTES.md"), "one\n");
  commit(root);
  return root;
}

test("the tree of a working copy is HEAD's once every change is committed, and differs while a file is changed or untracked", () => {
  const root = repository();
  assert.equal(treeOfWorkingCopy(root), headTree(root));
  writeFileSync(join(root, "NOTES.md"), "two\n");
  assert.notEqual(treeOfWorkingCopy(root), headTree(root), "changed and not committed");
  const checked = treeOfWorkingCopy(root);
  commit(root);
  assert.equal(headTree(root), checked, "what was checked and then committed is the same tree");
  writeFileSync(join(root, "new.md"), "new\n");
  assert.notEqual(treeOfWorkingCopy(root), headTree(root), "untracked");
  rmSync(join(root, "new.md"));
  writeFileSync(join(root, "run.log"), "ignored\n");
  assert.equal(treeOfWorkingCopy(root), headTree(root), "an ignored file is not part of the tree");
});

test("a tracked file that .gitignore also matches stays in the tree, and the checkout's own index is left as it was", () => {
  const root = repository();
  writeFileSync(join(root, "kept.log"), "tracked\n");
  gitOutput(root, ["add", "--force", "kept.log"]);
  commit(root);
  assert.equal(treeOfWorkingCopy(root), headTree(root));
  writeFileSync(join(root, "new.md"), "new\n");
  treeOfWorkingCopy(root);
  assert.equal(gitOutput(root, ["status", "--porcelain"]), "?? new.md", "still untracked: nothing was staged");
});

test("the temporary index is gone once the tree is made", () => {
  const scratch = tmpDir("check-stamp-scratch-");
  treeWithTmpdir(repository(), scratch);
  assert.deepEqual(readdirSync(scratch), []);
});

/** `treeOfWorkingCopy` of `root` with the machine's temporary directory set to `scratch`. */
function treeWithTmpdir(root: string, scratch: string): void {
  const before = process.env.TMPDIR;
  try {
    process.env.TMPDIR = scratch;
    treeOfWorkingCopy(root);
  } finally {
    restoreTmpdir(before);
  }
}

function restoreTmpdir(before: string | undefined): void {
  if (before === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = before;
}

test("a check that passes stamps the tree it checked, uncommitted changes included", async () => {
  const root = repository();
  writeFileSync(join(root, "NOTES.md"), "two\n");
  assert.equal(await main([], root), 0);
  const stamp = readStamp(root);
  assert.ok(stamp);
  assert.notEqual(stamp.tree, headTree(root));
  commit(root);
  assert.equal(stamp.tree, headTree(root));
});

test("a check with a failed stage removes the stamp an earlier run left", async () => {
  const root = repository(1);
  mkdirSync(join(root, "node_modules", ".cache", "check-changed"), { recursive: true });
  writeFileSync(stampPathOf(root), JSON.stringify({ tree: headTree(root), at: 1 }));
  assert.equal(await main([], root), 1);
  assert.equal(existsSync(stampPathOf(root)), false);
});

test("a run whose stages cannot start checked nothing, so it removes the stamp an earlier pass left and fails", async () => {
  const root = repository();
  assert.equal(await main([], root), 0);
  assert.ok(readStamp(root));
  await assert.rejects(mainWithTmpdir(root, join(root, "no-such-directory")));
  assert.equal(existsSync(stampPathOf(root)), false);
});

/**
 * `main` over the checkout at `root` with the machine's temporary directory set to `scratch`.
 * @param root the checkout to check
 * @param scratch the temporary directory
 * @returns the exit code
 */
async function mainWithTmpdir(root: string, scratch: string): Promise<number> {
  const before = process.env.TMPDIR;
  try {
    process.env.TMPDIR = scratch;
    return await main([], root);
  } finally {
    restoreTmpdir(before);
  }
}

test("--plan runs nothing: it writes no stamp and leaves the one that is there", async () => {
  const root = repository();
  assert.equal(await main(["--plan"], root), 0);
  assert.equal(existsSync(stampPathOf(root)), false);
  assert.equal(await main([], root), 0);
  const stamp = readStamp(root);
  writeFileSync(join(root, "NOTES.md"), "two\n");
  assert.equal(await main(["--plan"], root), 0);
  assert.deepEqual(readStamp(root), stamp);
});

test("a run against a base the caller names writes no stamp: it may have checked nothing", async () => {
  const root = repository();
  assert.equal(await main(["--base", "HEAD"], root), 0);
  assert.equal(existsSync(stampPathOf(root)), false);
});

test("a working copy git cannot add still runs the check, and leaves no stamp", async () => {
  const root = repository();
  assert.equal(await main([], root), 0);
  gitOutput(root, ["init", "-q", "nested"]);
  writeFileSync(join(root, "nested", "a.md"), "a\n");
  assert.equal(await main([], root), 0);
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
