/**
 * HEY-444 over a real repository: `read.test.ts` answers git from plain data, and only real git shows the commands find a merge's rename, a squash's split, and nothing of an unmerged branch.
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { movesOf } from "./find.ts";
import type { Clone } from "./find.types.ts";
import { emptyHistory } from "./history.ts";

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

/** A read of the repository at `root` as the board makes it, keeping `history` between reads. */
async function readOf(root: string, history = emptyHistory()): Promise<Clone> {
  const head = await defaultGit(root, ["rev-parse", "main"]);
  return { git: defaultGit, folder: root, head: head.trim(), history, diffs: new Map(), asked: new Set() };
}

test("HEY-444: real git finds a merge's rename and a squash's split, and leaves a file only an unmerged branch removed", async () => {
  const root = temporaryDirectory("hey-444-");
  history(root);
  const since = Date.parse("2000-01-01T00:00:00.000Z");
  const asked = ["src/renamed.py", "src/split.py", "src/kept.py", "src/never.py", "src/split/"];
  const moves = await movesOf(await readOf(root), new Map(asked.map((path) => [path, since])));
  assert.deepEqual(moves.keys().toArray(), ["src/renamed.py", "src/split.py"]);
  const renamed = moves.get("src/renamed.py");
  assert.deepEqual([renamed?.to, renamed?.pull], ["src/after.py", 7]);
  const split = moves.get("src/split.py");
  assert.deepEqual([split?.to, split?.pull, split?.added], [null, 8, ["src/split/one.py", "src/split/two.py"]]);
});
