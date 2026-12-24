import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { sandboxGitEnv } from "../lib/git-env.ts";

const PRUNE = fileURLToPath(new URL("../prune-worktrees.ts", import.meta.url));

test("a prune outside a repository says so and ends well, with no stack trace", () => {
  const plain = mkdtempSync(join(tmpdir(), "prune-outside-"));
  try {
    const run = spawnSync(process.execPath, [PRUNE, "--apply", plain], { cwd: plain, env: sandboxGitEnv(), encoding: "utf8" });
    assert.deepEqual([run.status, run.stderr], [0, ""]);
    assert.equal(run.stdout, `${plain} is not a git repository: it has no worktrees to prune\n`);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});

test("a repository git cannot read is still a failure, never taken for a directory outside one", () => {
  const broken = mkdtempSync(join(tmpdir(), "prune-broken-"));
  try {
    for (const folder of ["objects", "refs"]) mkdirSync(join(broken, ".git", folder), { recursive: true });
    writeFileSync(join(broken, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(broken, ".git", "config"), "[core\n");
    const run = spawnSync(process.execPath, [PRUNE, "--apply", broken], { cwd: broken, env: sandboxGitEnv(), encoding: "utf8" });
    assert.notEqual(run.status, 0);
  } finally {
    rmSync(broken, { recursive: true, force: true });
  }
});
