/**
 * The scheduled reading's default runner, against real git.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { AFTER_R1, body, R1, recorder, row, SCRIPT } from "./scheduled-reading.test.support.ts";
import { takeDueReading } from "./scheduled-reading.ts";
import type { RootCheck, ValuedResult } from "./scheduled-reading.types.ts";

test("the default runner against real git: a repository with one linked worktree counts 2, the same as `git worktree list | wc -l`", async () => {
  await inTemporaryRoot(async (root) => {
    const repository = join(root, "fixture");
    mkdirSync(repository);
    const git = (...arguments_: string[]) => execFileSync("git", ["-C", repository, ...arguments_], { env: sandboxGitEnvironment(), encoding: "utf8" });
    git("init", "-q");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "x");
    git("worktree", "add", "-q", "--detach", join(root, "linked"));
    const { post, posted } = recorder();
    const issueBody = body(`Reading-script: ${SCRIPT}`, "Reading-checkout: fixture", `Reading: 1 at ${R1}`);
    const result = await takeDueReading(row(issueBody), { now: AFTER_R1, post, reposRoot: root });
    assert.equal(result.kind, "posted");
    assert.equal((result as ValuedResult).value, 2);
    assert.match(posted[0].comment, /^Reading 1: 2 \(/m);
  });
});

async function inTemporaryRoot(check: RootCheck): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "scheduled-reading-"));
  try {
    await check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
