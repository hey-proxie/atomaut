import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { ReviewTreeOptions } from "./removal.test.types.ts";
import { removeReviewCheckoutAsync, uncommittedPathsOfAsync } from "./removal.ts";

/**
 * A review tree of reviewer-12 on the disk, with files in it, and a git that records its calls and refuses to remove or read a tree with no `.git`, as the real one does.
 * @param options the tree's settings
 * @param options.hasGit whether the tree's `.git` is still there
 */
function reviewTree({ hasGit }: ReviewTreeOptions) {
  const root = temporaryDirectory("half-removed-");
  const path = join(root, "reviewer-12");
  mkdirSync(join(path, "docs"), { recursive: true });
  writeFileSync(join(path, "docs", "a.md"), "a");
  if (hasGit) writeFileSync(join(path, ".git"), "gitdir: elsewhere");
  const calls: string[] = [];
  const git = async (_command: string, arguments_: string[]) => {
    calls.push(arguments_.join(" "));
    if (!hasGit && arguments_.some((argument) => argument === "remove" || argument === "status")) throw new Error("fatal: not a git repository");
    return "?? kept.txt\n";
  };
  return { root, path, calls, git };
}

test("a review tree that an interrupted removal left with no .git has nothing uncommitted", async () => {
  const { path, git } = reviewTree({ hasGit: false });
  assert.deepEqual(await uncommittedPathsOfAsync(path, git), []);
});

test("a review tree with its .git is still read by git, and is an error when git cannot read it", async () => {
  const { path, git } = reviewTree({ hasGit: true });
  assert.deepEqual(await uncommittedPathsOfAsync(path, git), ["kept.txt"]);
  await assert.rejects(uncommittedPathsOfAsync(path, async () => { throw new Error("git timed out"); }), /git timed out/);
});

test("the removal of a tree that an interrupted removal left is finished: its files go, the clone forgets it, and the log says so", async () => {
  const { root, path, calls, git } = reviewTree({ hasGit: false });
  const events: string[] = [];
  const answer = await removeReviewCheckoutAsync({ pr: 12, session: "reviewer-12", root, repoRoot: "/repo", git, record: ({ event }) => { events.push(event); } });
  assert.equal(answer, null);
  assert.equal(existsSync(path), false);
  assert.deepEqual(calls, [`-C /repo worktree remove --force ${path}`, "-C /repo worktree prune", "-C /repo update-ref -d refs/review/pr-12", "-C /repo update-ref -d refs/review/pr-12-base"]);
  assert.deepEqual(events, ["removing", "removed"]);
});

test("a tree with its .git is removed by git alone, and nothing here deletes its files", async () => {
  const { root, path, calls, git } = reviewTree({ hasGit: true });
  const request = { pr: 12, session: "reviewer-12", root, repoRoot: "/repo", record: () => undefined };
  assert.match(String(await removeReviewCheckoutAsync({ ...request, git })), /is still there after/);
  assert.deepEqual(calls, [`-C /repo worktree remove --force ${path}`]);
  assert.match(String(await removeReviewCheckoutAsync({ ...request, git: async () => { throw new Error("git timed out"); } })), /could not remove .*git timed out/);
  assert.equal(existsSync(join(path, "docs", "a.md")), true);
});
