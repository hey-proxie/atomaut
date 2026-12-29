/**
 * HEY-280: a folder move under a live git worktree, with real git.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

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

test("HEY-569: a process that holds a moved file open, and one that appends by its old path, both write to the file at its new path", () => {
  const home = temporaryDirectory("folder-move-entry-");
  const old = join(home, ".cache", "atomaut", "tick-cost.jsonl");
  mkdirSync(dirname(old), { recursive: true });
  writeFileSync(old, "before\n");
  const held = openSync(old, "a");
  assert.equal(migrateStateDirectories({ home, hostPath: join(home, "host.json"), warn: assert.fail }).length, 1);
  writeSync(held, "held\n");
  closeSync(held);
  appendFileSync(old, "by the old path\n");
  assert.equal(readFileSync(join(home, ".local", "state", "atomaut", "tick-cost.jsonl"), "utf8"), "before\nheld\nby the old path\n");
});
