/**
 * Two primaries of one origin, built with real git once per test file: the world of `update-primary-repo.e2e.test.ts` and of the stand-in's contract (`update-primary-git-memory.e2e.test.ts`).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import type { PrimaryClone } from "./update-primary-repository-fixture.types.ts";

/** Two primaries on one host, each behind the origin, a linked worktree of each, and the host file naming both (`witness` is its primary project). */
export const twoPrimaries = copiedRepository("primary-update-repo-", (base) => {
  const origin = join(base, "origin.git");
  const seed = join(base, "seed");
  fixtureGit(base, "init", "--bare", "-q", "-b", "main", origin);
  fixtureGit(base, "clone", "-q", origin, seed);
  push(seed, "1");
  const [witness, control] = ["witness", "control"].map((name) => primaryOf(base, origin, name)) as [PrimaryClone, PrimaryClone];
  push(seed, "2");
  const [newest, stale] = shas(seed);
  return { base, host: writeHostFile(join(base, "host.json"), witness.primary, control.primary), witness, control, newest, stale };
});

/** Commits `text` in the clone `seed` and pushes it to the origin's `main`. */
function push(seed: string, text: string): void {
  writeFileSync(join(seed, "a.txt"), text);
  fixtureGit(seed, "add", ".");
  fixtureGit(seed, "commit", "-q", "-m", text);
  fixtureGit(seed, "push", "-q", "origin", "HEAD:main");
}

/** The `seed`'s last commit and the one before it. */
const shas = (seed: string): [string, string] => fixtureGit(seed, "rev-parse", "HEAD", "HEAD~1").trim().split("\n") as [string, string];

/** The host file at `path` naming the `witness` and `control` primaries. */
function writeHostFile(path: string, witness: string, control: string): string {
  writeFileSync(path, JSON.stringify({ primary: "witness", projects: [{ id: "witness", checkout: witness }], clones: { witness, control } }));
  return path;
}

/** The primary clone of `origin` named `name` under `base`, detached, with a linked worktree of it. */
function primaryOf(base: string, origin: string, name: string): PrimaryClone {
  const primary = join(base, "repos", name);
  const worktree = join(base, "worktrees", name);
  fixtureGit(base, "clone", "-q", origin, primary);
  fixtureGit(primary, "checkout", "-q", "--detach", "origin/main");
  fixtureGit(primary, "worktree", "add", "-q", "--detach", worktree);
  return { primary, worktree };
}

/** The commit the primary at `path` is at. */
export const headOf = (path: string): string => fixtureGit(path, "rev-parse", "HEAD").trim();
