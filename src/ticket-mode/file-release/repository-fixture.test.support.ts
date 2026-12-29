/** An origin and a worktree on a ticket's branch, for the release's end-to-end tests (HEY-595). */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { unmergedFiles } from "./unmerged.ts";

export const BRANCH = "admin/a11-1";

/** An origin with `session.ts` on main, a second clone `other` to merge in, and `run/repo` on {@link BRANCH}. */
export const repositories = copiedRepository("hey-595-", (root) => {
  const origin = join(root, "origin.git");
  const other = seededClone(root, origin);
  return { origin, other, run: branchClone(root, origin) };
});

function seededClone(root: string, origin: string): string {
  const other = join(root, "other");
  fixtureGit(root, "init", "-q", "--bare", "-b", "main", origin);
  fixtureGit(root, "clone", "-q", origin, other);
  commit(other, "session.ts", "one\n");
  fixtureGit(other, "push", "-q", "origin", "HEAD:main");
  return other;
}

/** Write `text` to `file` under `folder` and commit it. */
export function commit(folder: string, file: string, text: string): void {
  write(folder, file, text);
  fixtureGit(folder, "add", "-A");
  fixtureGit(folder, "commit", "-q", "-m", file);
}

/** Write `text` to `file` under `folder`. */
export function write(folder: string, file: string, text: string): void {
  mkdirSync(dirname(join(folder, file)), { recursive: true });
  writeFileSync(join(folder, file), text);
}

function branchClone(root: string, origin: string): string {
  const run = join(root, "run", "repo");
  mkdirSync(join(root, "run"));
  fixtureGit(root, "clone", "-q", origin, run);
  fixtureGit(run, "checkout", "-q", "-b", BRANCH);
  return run;
}

/** The git the release reads with: `arguments_` run in `cwd`. */
export const git = (cwd: string, arguments_: string[]): Promise<string> => Promise.resolve(fixtureGit(cwd, ...arguments_));

/** A commit of `session.ts` in `run`, sent to `branch` on the origin. */
export const sent = (run: string, branch = BRANCH) => {
  commit(run, "session.ts", "two\n");
  fixtureGit(run, "push", "-q", "origin", `HEAD:${branch}`);
};
export const unmerged = async (run: string) => {
  fixtureGit(run, "fetch", "-q", "origin");
  return await unmergedFiles(git, run, BRANCH);
};
export const HELD = ["session.ts"];

/** Merge the ticket branch in `other`: `how` makes a merge commit or a squash. */
export function merge(other: string, how: "--no-ff" | "--squash"): void {
  fixtureGit(other, "fetch", "-q", "origin");
  fixtureGit(other, "merge", "-q", how, ...(how === "--no-ff" ? ["-m", "merge"] : []), `origin/${BRANCH}`);
  if (how === "--squash") fixtureGit(other, "commit", "-q", "-m", "squash");
}
