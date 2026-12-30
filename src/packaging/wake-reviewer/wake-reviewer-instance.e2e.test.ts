/**
 * The cases of `wake-reviewer-instance.test.ts` (which says what is pinned) that are about programs: the review checkout with real git, and the wake entry as the tick starts it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { prepareReviewCheckout } from "../../prompt-session/reviewer-repoint/checkout.ts";
import { defaultGitAsync } from "../../ticket-mode/reviewer-gate/reviewer-start-async/real-programs.ts";
import { removeReviewCheckoutAsync } from "../../ticket-mode/reviewer-gate/reviewer-start-async/removal.ts";
import type { RefusalReading } from "./wake-reviewer-instance.types.ts";

test("#2401 (7e): the checkout is REAL git, not only a fake -- fetched from `refs/pull/<n>/head`, re-pointed on a push, "
  + "removed with its ref", async () => {
  await assertRealGitCheckout(temporaryDirectory("wake-rv-real-git-"));
});

async function assertRealGitCheckout(directory: string) {
  const git = (cwd: string, ...arguments_: string[]) => {
    const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...arguments_],
      { cwd, encoding: "utf8", env: sandboxGitEnvironment() });
    assert.equal(result.status, 0, `git ${arguments_.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const origin = join(directory, "origin");
  mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  writeFileSync(join(origin, "a.txt"), "one\n");
  mkdirSync(join(origin, "packages", "a"), { recursive: true });
  writeFileSync(join(origin, "packages", "a", "index.js"), "// package a\n");
  writeFileSync(join(origin, "packages", "a", "package.json"), JSON.stringify({ name: "@a11ign/a" }));
  git(origin, "add", "."); git(origin, "commit", "-q", "-m", "one");
  const first = git(origin, "rev-parse", "HEAD");
  git(origin, "update-ref", "refs/pull/7/head", first);
  const primary = join(directory, "primary");
  git(directory, "clone", "-q", origin, primary);
  mkdirSync(join(primary, "node_modules", "left-pad"), { recursive: true });
  const root = join(directory, "reviews");

  const one = prepareReviewCheckout({ pr: 7, session: "reviewer-7", root, repoRoot: primary });
  assert.deepEqual(one, { path: join(root, "reviewer-7"), head: first }, JSON.stringify(one));
  assert.equal(readFileSync(join(root, "reviewer-7", "a.txt"), "utf8"), "one\n");
  const modules = join(root, "reviewer-7", "node_modules");
  assert.equal(realpathSync(join(modules, "left-pad")), realpathSync(join(primary, "node_modules", "left-pad")),
    "a third-party package resolves to the tick's checkout, with no install");
  assert.equal(realpathSync(join(modules, "@a11ign", "a")), realpathSync(join(root, "reviewer-7", "packages", "a")),
    "and an `@a11ign/*` one to THIS tree, never to the primary's source");

  writeFileSync(join(origin, "a.txt"), "two\n");
  git(origin, "commit", "-aq", "-m", "two");
  const second = git(origin, "rev-parse", "HEAD");
  git(origin, "update-ref", "refs/pull/7/head", second);
  const two = prepareReviewCheckout({ pr: 7, session: "reviewer-7", root, repoRoot: primary });
  assert.deepEqual(two, { path: join(root, "reviewer-7"), head: second }, "the SAME path, at the new head");
  assert.equal(readFileSync(join(root, "reviewer-7", "a.txt"), "utf8"), "two\n");

  git(primary, "update-ref", "refs/review/pr-7-base", second);
  assert.equal(await removeReviewCheckoutAsync({ pr: 7, session: "reviewer-7", root, repoRoot: primary, git: defaultGitAsync, record: () => {} }), null);
  assert.equal(existsSync(join(root, "reviewer-7")), false, "the tree is gone");
  assert.equal(git(primary, "worktree", "list", "--porcelain").includes("reviewer-7"), false, "and so is its metadata");
  assert.equal(spawnSync("git", ["-C", primary, "rev-parse", "--verify", "-q", "refs/review/pr-7"], { env: sandboxGitEnvironment() }).status, 1, "and its ref");
  assert.equal(spawnSync("git", ["-C", primary, "rev-parse", "--verify", "-q", "refs/review/pr-7-base"], { env: sandboxGitEnvironment() }).status, 1, "and its base's ref (A11-375)");
  const gone = prepareReviewCheckout({ pr: 404, session: "reviewer-404", root, repoRoot: primary });
  assert.match(String((gone as RefusalReading).refusal), /no review checkout for PR #404/, "a pull request with no head is refused");
}
