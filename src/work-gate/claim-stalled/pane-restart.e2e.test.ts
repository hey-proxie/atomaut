// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every case is given what it reads, and no GitHub account is what this file tests
/**
 * The claim-stall git reads over a real repository: only real git says whether it accepts the arguments they are asked with.
 */
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { workAtRisk, fileMove, gitRun, gitInvocation, newestOwnCommit } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { statMtime, doesPathExist } from "../../claims/claim-stall.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import type { ScratchAssertion } from "./pane-restart.types.ts";

function assertGitReadsMatchRealRepository(directory: string) {
  const git = (...arguments_: string[]) => fixtureGit(directory, ...arguments_);
  git("init", "-q", "-b", "main");
  writeFileSync(join(directory, "a.txt"), "one\n");
  git("add", "a.txt");
  git("commit", "-q", "-m", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-q", "-b", "agent/x-1");
  const io = { git: gitRun, exists: doesPathExist, mtime: statMtime };
  assert.equal(gitRun(directory, ["status", "--porcelain", "--untracked-files=all", "-z"]).status, 0, "real git accepts the argv every reader here builds");
  assert.deepEqual(workAtRisk(io, { worktree: directory, branch: "agent/x-1", repo: directory }), { state: "none", dirty: 0, unpushed: 0 }, "clean, and nothing ahead");
  assert.equal(newestOwnCommit(gitRun, directory, "agent/x-1"), null, "a branch not ahead of main has NO commit of its own: its tip's date is main's");
  assert.equal(newestOwnCommit(gitRun, directory, "origin/agent/x-1"), null, "a ref that does not exist is `null`, not a failure");
  writeFileSync(join(directory, "b.txt"), "two\n");
  const moved = fileMove(io, directory);
  assert.ok(moved !== null && Math.abs(moved - Date.now()) < 60_000, `an untracked file is a move at its mtime, read ${moved}`);
  assert.equal(workAtRisk(io, { worktree: directory, branch: "agent/x-1", repo: directory }).state, "at-risk", "untracked work is at risk");
  git("add", "b.txt");
  git("commit", "-q", "-m", "own");
  const own = newestOwnCommit(gitRun, directory, "agent/x-1");
  assert.ok(own !== null && Math.abs(own - Date.now()) < 60_000, "a commit ahead of main is a move");
  assert.deepEqual(workAtRisk(io, { worktree: directory, branch: "agent/x-1", repo: directory }), { state: "at-risk", dirty: 0, unpushed: 1 }, "committed, and on no remote");
  git("update-ref", "refs/remotes/origin/agent/x-1", "HEAD");
  assert.equal(workAtRisk(io, { worktree: directory, branch: "agent/x-1", repo: directory }).state, "none", "pushed: it exists elsewhere, so it is not at risk");
  assert.equal(gitRun(join(directory, "missing"), ["status"]).status === 0, false, "a directory that is not a repository is a failure, which every caller reads as UNREADABLE");
}

test("#2470 the git argv is VALID for real git: `--no-optional-locks` is a GLOBAL option, so `status` is not given it (the first live run exited 129)", () => {
  const invocation = gitInvocation("/x", ["status", "--porcelain"]);
  assert.deepEqual(invocation, ["-C", "/x", "--no-optional-locks", "status", "--porcelain"], "global option before the subcommand");
  inScratchDirectory(assertGitReadsMatchRealRepository);
});

function inScratchDirectory(assertIn: ScratchAssertion): void {
  const directory = mkdtempSync(join(tmpdir(), "claim-stall-git-"));
  try {
    assertIn(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
