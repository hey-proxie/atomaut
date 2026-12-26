// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `git` over repositories this file makes in temporary directories; nothing reaches `gh`
/** The tree of the working copy as it would be committed, which `check:changed` stamps (HEY-137): git's own behaviour is the subject. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitOutput, treeOfWorkingCopy } from "./check-stamp.ts";
import { copiedRepository } from "./copied-repository-fixture.ts";
import { temporaryDirectory } from "../temporary-fixture.ts";

const commit = (root: string): void => {
  gitOutput(root, ["add", "-A"]);
  gitOutput(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "c"]);
};
const headTree = (root: string): string => gitOutput(root, ["rev-parse", "HEAD^{tree}"]);

/** A repository on `main` with one commit: a `.gitignore` and a note. */
const built = copiedRepository("check-stamp-tree-", (root) => {
  gitOutput(root, ["init", "-q", "-b", "main"]);
  writeFileSync(join(root, ".gitignore"), "node_modules/\n*.log\n");
  writeFileSync(join(root, "NOTES.md"), "one\n");
  commit(root);
  return { root };
});

test("the tree of a working copy is HEAD's once every change is committed, and differs while a file is changed or untracked", () => {
  const { root } = built();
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
  const { root } = built();
  writeFileSync(join(root, "kept.log"), "tracked\n");
  gitOutput(root, ["add", "--force", "kept.log"]);
  commit(root);
  assert.equal(treeOfWorkingCopy(root), headTree(root));
  writeFileSync(join(root, "new.md"), "new\n");
  treeOfWorkingCopy(root);
  assert.equal(gitOutput(root, ["status", "--porcelain"]), "?? new.md", "still untracked: nothing was staged");
});

test("the temporary index is gone once the tree is made", () => {
  const scratch = temporaryDirectory("check-stamp-scratch-");
  treeWithTmpdir(built().root, scratch);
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
