// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- temporary directories and a git repository made in one; no token, key or GitHub call is made
/**
 * HEY-280: a folder move under a live git worktree, with real git.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { migrateStateDirectories } from "./state-directory-migration.ts";

/**
 * Runs git in `cwd` with a fixed identity and no system or global config, and returns its output.
 * @param cwd the folder git runs in
 * @param arguments_ the git arguments
 */
const git = (cwd: string, ...arguments_: string[]): string => execFileSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", ...arguments_], { cwd, encoding: "utf8", env: sandboxGitEnvironment({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }) });

test("HEY-280: a run live in a git worktree of the old state directory writes, reads its status and commits through its old path after the move", () => {
  const home = temporaryDirectory("folder-move-live-");
  const clone = join(home, "clone");
  const oldState = join(home, ".local", "state", "agent-org");
  const worktree = join(oldState, "tickets", "worktrees", "HEY-1", "atomaut");
  mkdirSync(clone);
  git(clone, "init", "--quiet", "--initial-branch=main");
  git(clone, "commit", "--quiet", "--allow-empty", "-m", "first");
  mkdirSync(dirname(worktree), { recursive: true });
  git(clone, "worktree", "add", "--quiet", "-b", "hey-1", worktree);
  assert.equal(migrateStateDirectories({ home, hostPath: join(home, "host.json"), warn: assert.fail }).length, 1);
  writeFileSync(join(worktree, "made-after.txt"), "work");
  assert.equal(git(worktree, "status", "--porcelain").trim(), "?? made-after.txt");
  git(worktree, "add", "made-after.txt");
  git(worktree, "commit", "--quiet", "-m", "after the move");
  assert.equal(git(clone, "log", "-1", "--format=%s", "hey-1").trim(), "after the move");
  assert.equal(readFileSync(join(home, ".local", "state", "atomaut", "tickets", "worktrees", "HEY-1", "atomaut", "made-after.txt"), "utf8"), "work");
});
