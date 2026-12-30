/**
 * END TO END: what `check:changed` takes as changed, over a real repository, staged and unstaged changes among it. The selection and the plan are in `check-changed-selection.test.ts`, which starts no program.
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { changedSince, mergeBaseOf } from "../../../scripts/check-changed/check-plan-program.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

/** A git repository on a `feature` branch of `main`, which holds one line in each of `names` under its root. */
function repository(names: readonly string[]) {
  const root = temporaryDirectory("check-changed-repo-");
  const git = (...arguments_: string[]) => fixtureGit(root, ...arguments_).trim();
  git("init", "--quiet", "--initial-branch=main");
  for (const name of names) writeFileSync(join(root, name), "1\n");
  git("add", "-A");
  git("commit", "--quiet", "-m", "base");
  git("checkout", "--quiet", "-b", "feature");
  return { root, git };
}

test("the changed files are every path since the merge base: committed, staged, unstaged, untracked and deleted", () => {
  const { root, git } = repository(["leaf.ts", "gone.ts", "staged.ts", "loose.ts"]);
  writeFileSync(join(root, "leaf.ts"), "2\n");
  git("commit", "--quiet", "-am", "committed");
  writeFileSync(join(root, "staged.ts"), "export const s = 2;\n");
  git("add", "staged.ts");
  writeFileSync(join(root, "loose.ts"), "export const l = 2;\n");
  writeFileSync(join(root, "new.ts"), "export const n = 1;\n");
  rmSync(join(root, "gone.ts"));
  assert.deepEqual(changedSince(root, mergeBaseOf(root, { base: "main" })), ["gone.ts", "leaf.ts", "loose.ts", "new.ts", "staged.ts"]);
});
