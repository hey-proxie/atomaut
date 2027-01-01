/**
 * A real repository with every kind of removal the read of moved paths answers for, and both reads of it: the board's, and the one it replaced (HEY-677). Each end-to-end test over it is a file of its own, as one file may start 50 programs.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { movesOf } from "./find.ts";
import type { Clone } from "./find.types.ts";
import { emptyHistory } from "./history.ts";
import { movePathByPath } from "./path-by-path.test.support.ts";
import type { Compared } from "./same-answers.test.support.types.ts";

const ASKED = ["gone.py", "old/", "moved/", "name.py", "back.py", "never.py", "later.py"];

/** The paths asked about that {@link landRemovals} moves. */
export const MOVED = ["gone.py", "old/", "moved/", "name.py"];

/** Land with `git`, `write` and `commit` a removed file and folder, a renamed file, a folder renamed whole, and a file removed and put back. */
export function landRemovals({ git, write, commit }: ReturnType<typeof repository>): void {
  git("rm", "-q", "-r", "gone.py", "back.py", "old");
  commit("remove them (#1)");
  git("mv", "moved", "renamed");
  git("mv", "name.py", "renamed.py");
  commit("rename them (#2)");
  write("back.py");
  git("add", "back.py");
  commit("put one back (#3)");
}

/** A repository in `root` of files and folders for {@link landRemovals} to move, and the git and writing its commits are made with. */
export function repository(root: string) {
  const git = (...commandArguments: string[]) => fixtureGit(root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...commandArguments);
  const write = (path: string) => writeLines(root, path);
  const commit = (message: string) => git("commit", "-m", message);
  git("init", "-b", "main");
  for (const path of ["gone.py", "old/a.py", "moved/c.py", "name.py", "back.py", "later.py"]) write(path);
  git("add", "-A");
  commit("init");
  return { git, write, commit };
}

/** Write the file `path` under `root`, with lines of its own so that git follows it through a rename. */
function writeLines(root: string, path: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), Array.from({ length: 40 }, (_, at) => `${path} line ${at}`).join("\n"));
}

/**
 * That the board's read and the read of one path after the other give the same moves, those of `moved`.
 * @param read the repository at `root`, the `asked` paths, the time `since` which a removal counts, and the `history` the board's read keeps
 * @param read.root the repository's folder
 * @param read.since the time since which a removal counts
 * @param read.history what the board's read keeps
 * @param read.asked the paths asked about
 * @param moved the paths both are to report
 */
export async function assertSameAnswers({ root, since = 0, history, asked = ASKED }: Compared, moved: readonly string[]) {
  const together = await readTogether({ root, since, history, asked });
  const clone = { git: defaultGit, folder: root, ref: "main", diffs: new Map() };
  const alone = new Map();
  for (const path of asked) {
    const found = await movePathByPath(clone, path, new Date(since).toISOString());
    if (found !== null) alone.set(path, found);
  }
  assert.deepEqual(together, alone);
  assert.deepEqual(together.keys().toArray(), moved);
}

/** The board's read of the `asked` paths of the repository at `root`, each removed `since` a time, keeping `history`. */
export async function readTogether({ root, since = 0, history, asked = ASKED }: Compared) {
  return movesOf(await readOf(root, history), new Map(asked.map((path) => [path, since])));
}

/** A read of the repository at `root` as the board makes it, keeping `history` between reads. */
export async function readOf(root: string, history = emptyHistory()): Promise<Clone> {
  const head = await defaultGit(root, ["rev-parse", "main"]);
  return { git: defaultGit, folder: root, head: head.trim(), history, diffs: new Map(), asked: new Set() };
}
