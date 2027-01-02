/**
 * HEY-706: a reviewer left a one-line fault in its review tree, put in to try the tests, and every later start failed with "Your local changes to the following files would be overwritten by checkout". Asked of real git.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { reviewCheckoutPath } from "./reviewer-environment.ts";
import { prepareReviewCheckoutAsync } from "./reviewer-start-async/checkout.ts";
import { discardReviewerChanges, isLinkedWorktree } from "./reviewer-start-async/discard.ts";
import { defaultGitAsync } from "./reviewer-start-async/real-programs.ts";

const PR = 7;
const SESSION = `reviewer-${PR}`;

/** An origin with pull request 7, a clone of it, and the review tree a first start made, built once: a copy of it starts no program. */
const copyOfWorld = copiedRepository("review-discard-", (root) => {
  const origin = join(root, "origin");
  const clone = join(root, "clone");
  fixtureGit(root, "init", "--quiet", "--initial-branch=main", origin);
  pushHead(origin, "first\n");
  fixtureGit(root, "clone", "--quiet", origin, clone);
  fixtureGit(clone, "worktree", "add", "--quiet", "--detach", reviewCheckoutPath(SESSION, root), "HEAD");
  return { root, origin, clone };
});

/** One test's copy of the world, with a start on it and a way to push the pull request's next head. */
function world() {
  const { root, origin, clone } = copyOfWorld();
  const push = (text: string, added?: string) => { pushHead(origin, text, added); };
  const journal: string[] = [];
  const record = (line: string): void => { journal.push(line); };
  const start = async () => prepareReviewCheckoutAsync({ pr: PR, session: SESSION, root, repoRoot: clone, git: defaultGitAsync, link: () => null, journal: record });
  return { clone, push, start, journal, record, tree: reviewCheckoutPath(SESSION, root) };
}

/** Pushes `text` as the next head of the pull request in `origin`, in `a.ts` and in the file `added`. */
function pushHead(origin: string, text: string, added = "a.ts") {
  writeFileSync(join(origin, "a.ts"), text);
  writeFileSync(join(origin, added), text);
  fixtureGit(origin, "add", "--", "a.ts", added);
  fixtureGit(origin, "commit", "--quiet", "-m", "a");
  fixtureGit(origin, "update-ref", `refs/pull/${PR}/head`, "HEAD");
}

test("HEY-706: a start throws away what the last reviewer changed in its tree, journals 20 lines of it, and keeps the verdict file", async () => {
  const { push, start, journal, tree } = world();
  writeFileSync(join(tree, "a.ts"), Array.from({ length: 40 }, (_, line) => `fault ${line}\n`).join(""));
  fixtureGit(tree, "add", "--", "a.ts");
  writeFileSync(join(tree, "probe.ts"), "left behind\n");
  writeFileSync(join(tree, "review-verdict.md"), "verdict\n");
  push("second\n");

  const answer = await start();

  assert.ok("head" in answer, JSON.stringify(answer));
  assert.equal(readFileSync(join(tree, "a.ts"), "utf8"), "second\n");
  assert.equal(existsSync(join(tree, "probe.ts")), false);
  assert.equal(readFileSync(join(tree, "review-verdict.md"), "utf8"), "verdict\n");
  assert.equal(journal.length, 1);
  assert.match(journal[0], /probe\.ts/);
  assert.match(journal[0], /\+fault 0\n/);
  assert.equal(journal[0].split("\n").length, 22, "the heading, 20 lines and the count of the rest");
});

test("HEY-706: a start on a tree nothing was changed in journals nothing", async () => {
  const { push, start, journal } = world();
  push("second\n");
  await start();
  assert.deepEqual(journal, []);
});

test("HEY-706: a file left where the next head adds one does not fail the start", async () => {
  const { push, start, tree } = world();
  writeFileSync(join(tree, "notes.md"), "the reviewer's notes\n");
  push("second\n", "notes.md");

  const answer = await start();

  assert.ok("head" in answer, JSON.stringify(answer));
  assert.equal(readFileSync(join(tree, "notes.md"), "utf8"), "second\n");
});

test("HEY-706: a folder that is a clone is never thrown away from", async () => {
  const { clone, record } = world();
  writeFileSync(join(clone, "a.ts"), "a person's work\n");
  await discardReviewerChanges({ path: clone, head: "HEAD", git: async () => { throw new Error("git was run in a clone"); }, journal: record, isLinkedTree: isLinkedWorktree });
  assert.equal(readFileSync(join(clone, "a.ts"), "utf8"), "a person's work\n");});
