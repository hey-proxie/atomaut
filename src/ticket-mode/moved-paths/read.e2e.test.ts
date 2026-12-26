// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every case is given what it reads, and no GitHub account is what this file tests
/**
 * HEY-444 over a real repository: `read.test.ts` answers git from plain data, and only real git shows the commands find a merge's rename, a squash's split, and nothing of an unmerged branch.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { moveOf } from "./find.ts";

const lines = (name: string): string => Array.from({ length: 40 }, (_, at) => `${name} line ${at}`).join("\n");

/** A repository in `root` whose main had a file renamed by a merge commit, one split by a squash commit, and one removed only on a branch nobody merged. */
function history(root: string): void {
  const git = (...commandArguments: string[]) => fixtureGit(root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...commandArguments);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = (message: string) => { git("add", "-A"); git("commit", "-m", message); };
  git("init", "-b", "main");
  for (const name of ["renamed.py", "split.py", "kept.py"]) write(`src/${name}`, lines(name));
  commit("init");
  git("checkout", "-b", "rename");
  git("mv", "src/renamed.py", "src/after.py");
  commit("rename it");
  git("checkout", "main");
  git("merge", "--no-ff", "-m", "Merge pull request #7 from x/rename", "rename");
  rmSync(join(root, "src/split.py"));
  write("src/split/one.py", lines("one"));
  write("src/split/two.py", lines("two"));
  commit("refactor: split it (#8)");
  git("checkout", "-b", "unmerged");
  git("rm", "src/kept.py");
  commit("remove it (#9)");
  git("checkout", "main");
}

test("HEY-444: real git finds a merge's rename and a squash's split, and leaves a file only an unmerged branch removed", async () => {
  const root = temporaryDirectory("hey-444-");
  history(root);
  const clone = { git: defaultGit, folder: root, ref: "main", diffs: new Map() };
  const since = "2000-01-01T00:00:00.000Z";
  const renamed = await moveOf(clone, "src/renamed.py", since);
  assert.deepEqual([renamed?.to, renamed?.pull], ["src/after.py", 7]);
  const split = await moveOf(clone, "src/split.py", since);
  assert.deepEqual([split?.to, split?.pull, split?.added], [null, 8, ["src/split/one.py", "src/split/two.py"]]);
  assert.equal(await moveOf(clone, "src/kept.py", since), null);
  assert.equal(await moveOf(clone, "src/never.py", since), null);
  assert.equal(await moveOf(clone, "src/split/", since), null);
});
