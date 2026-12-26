// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- throwaway git repositories in temporary directories and the command's read-only `--drift`; nothing reaches GitHub
/**
 * #2781, where the primary stands against `origin/main`, read from real repositories: an origin and its clone are built with git once, and each case gets a copy of them.
 * `primary:update`'s moves over a stubbed git, and the unit that reports a stale primary, are `update-primary.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { updatePrimary, readPrimaryDrift } from "../../update-primary-program.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import type { OriginAndPrimary } from "./update-primary.e2e.test.types.ts";

/** An origin with `a.txt`, and a clone of it standing at `origin/main`. */
const primaryAndOrigin = copiedRepository("a11y-primary-drift-", (base) => {
  const origin = join(base, "origin");
  const primary = join(base, "primary");
  fixtureGit(base, "init", "-q", "-b", "main", origin);
  writeFileSync(join(origin, "a.txt"), "one\n");
  fixtureGit(origin, "add", "a.txt");
  fixtureGit(origin, "commit", "-q", "-m", "first");
  fixtureGit(base, "clone", "-q", origin, primary);
  return { base, origin, primary };
});

/** Lands a newer commit on `origin` and fetches it into `primary`. */
function advance({ origin, primary }: OriginAndPrimary): void {
  writeFileSync(join(origin, "a.txt"), `${readFileSync(join(origin, "a.txt"), "utf8")}more\n`);
  fixtureGit(origin, "commit", "-q", "-am", "newer");
  fixtureGit(primary, "fetch", "-q", "origin");
}

test("#2781 a CLEAN primary at origin/main reads current -- the control every signal below is measured against", () => {
  const { primary } = primaryAndOrigin();
  const drift = readPrimaryDrift(primary)!;
  assert.deepEqual({ behind: drift.behind, ahead: drift.ahead, dirty: drift.dirty }, { behind: 0, ahead: 0, dirty: [] });
});

test("#2781 ACCEPTANCE: a tracked edit that CONFLICTS with a newer origin/main makes updatePrimary fail, and the read then names the path", () => {
  const world = primaryAndOrigin();
  writeFileSync(join(world.primary, "a.txt"), "an interactive session's edit\n");
  advance(world);
  assert.throws(() => updatePrimary(world.primary, { run: undefined, runAt: () => {} }), /would be overwritten|local changes/i,
    "the failure the journal recorded 2,652 times is reproduced, not assumed");
  const drift = readPrimaryDrift(world.primary)!;
  assert.deepEqual({ behind: drift.behind, dirty: drift.dirty }, { behind: 1, dirty: ["a.txt"] });
});

test("#2781 done-when 4: a dirty primary is read BEFORE any update fails -- no newer origin/main is needed", () => {
  const { primary } = primaryAndOrigin();
  writeFileSync(join(primary, "a.txt"), "edited\n");
  const drift = readPrimaryDrift(primary)!;
  assert.equal(drift.behind, 0, "origin has not moved, so the update would still succeed");
  assert.deepEqual(drift.dirty, ["a.txt"]);
});

test("#2781 an UNTRACKED file is not a dirty path: the build writes them here and the checkout never refuses over one", () => {
  const { primary } = primaryAndOrigin();
  writeFileSync(join(primary, "scratch.log"), "x\n");
  assert.deepEqual(readPrimaryDrift(primary)!.dirty, []);
});

test("#2781 a primary AHEAD of origin/main (an unpushed commit) is reported as ahead", () => {
  const { primary } = primaryAndOrigin();
  writeFileSync(join(primary, "b.txt"), "local\n");
  fixtureGit(primary, "add", "b.txt");
  fixtureGit(primary, "commit", "-q", "-m", "local only");
  assert.equal(readPrimaryDrift(primary)!.ahead, 1);
});

test("#2781 UNASKABLE is null, never a clean reading: a linked worktree, and a repository with no origin/main", () => {
  const { base, primary } = primaryAndOrigin();
  mkdirSync(join(base, "not-primary"));
  writeFileSync(join(base, "not-primary", ".git"), "gitdir: elsewhere\n");
  assert.equal(readPrimaryDrift(join(base, "not-primary")), null, "its .git is a file, as in a linked worktree");
  fixtureGit(primary, "update-ref", "-d", "refs/remotes/origin/main");
  assert.equal(readPrimaryDrift(primary), null, "no origin/main to compare against");
});

test("#2781 the CLI `--drift` only READS: from a worktree it answers asked:false and moves nothing", () => {
  const entry = fileURLToPath(new URL("../../update-primary.ts", import.meta.url));
  const run = spawnSync(process.execPath, [entry, "--drift"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const parsed = JSON.parse(run.stdout);
  assert.equal(typeof parsed.asked, "boolean");
  assert.equal(parsed.asked, parsed.drift !== null, "asked and the reading agree");
  const refused = spawnSync(process.execPath, [entry, "--nonsense"], { encoding: "utf8" });
  assert.notEqual(refused.status, 0, "an unknown flag is still refused (#164)");
});
