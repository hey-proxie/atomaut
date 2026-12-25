// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- real git, in repositories this file builds in its own temporary directories; nothing reaches a network remote
/**
 * The merge of a blocker's branch with real git and the real `git` seam: what it pushes, what a conflict leaves, and what a refused push leaves.
 * `stack-rebase.test.ts` holds every case over the in-memory git.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit } from "../../lib/git-fixture.ts";
import { tmpDirForFile } from "../../lib/tmp-fixture.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { mergeBaseIn, remoteHead } from "./stack-rebase.ts";

const root = tmpDirForFile("stack-merge-e2e-");
after(() => rmSync(root, { recursive: true, force: true }));
const origin = join(root, "origin.git");
const clone = join(root, "clone");
const worktree = join(root, "worktree");
const run = (cwd: string, ...args: string[]) => fixtureGit(cwd, ...args).trim();

const commit = (cwd: string, file: string, text: string) => {
  writeFileSync(join(cwd, file), text);
  run(cwd, "add", file);
  run(cwd, "commit", "-q", "-m", file);
  return run(cwd, "rev-parse", "HEAD");
};

/** The blocker's branch moves in the clone and is pushed. Takes `text`. */
const moveBlocker = (text: string) => {
  run(clone, "checkout", "-q", "blocker");
  const head = commit(clone, "blocker.txt", text);
  run(clone, "push", "-q", "origin", "blocker");
  return head;
};

function build() {
  run(root, "init", "-q", "--bare", "-b", "main", origin);
  run(root, "clone", "-q", origin, clone);
  run(clone, "checkout", "-q", "-b", "blocker");
  const sha = commit(clone, "blocker.txt", "one\n");
  run(clone, "push", "-q", "origin", "blocker");
  run(clone, "worktree", "add", "-q", "-b", "ticket", worktree, "origin/blocker");
  commit(worktree, "ticket.txt", "ticket\n");
  return { branch: "blocker", sha };
}

const base = build();

test("real git: a moved blocker branch is merged and pushed, and its head is read off the remote", async () => {
  const before = run(worktree, "rev-parse", "HEAD");
  const head = moveBlocker("one\ntwo\n");
  assert.equal(await remoteHead(defaultGit, clone, "blocker"), head);
  const result = await mergeBaseIn({ git: defaultGit, worktree, own: "ticket", base });
  assert.deepEqual(result, { ok: true, from: base.sha, to: head, moved: true, pushed: { from: before, to: run(origin, "rev-parse", "refs/heads/ticket") } });
});

test("real git: a push the remote refuses puts the run's branch back", async () => {
  moveBlocker("one\ntwo\nthree\n");
  mkdirSync(join(origin, "hooks"), { recursive: true });
  writeFileSync(join(origin, "hooks", "pre-receive"), "#!/bin/sh\necho refused by the test >&2\nexit 1\n", { mode: 0o755 });
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git: defaultGit, worktree, own: "ticket", base });
  assert.match(result.ok ? "" : result.reason, /^was refused by the remote: /);
  assert.equal(run(worktree, "rev-parse", "HEAD"), before);
});

test("real git: a conflicting merge is aborted and names its files", async () => {
  commit(worktree, "blocker.txt", "ours\n");
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git: defaultGit, worktree, own: "ticket", base });
  assert.deepEqual(result, { ok: false, reason: "conflicted in blocker.txt", conflict: ["blocker.txt"] });
  assert.equal(run(worktree, "rev-parse", "HEAD"), before);
  assert.equal(run(worktree, "status", "--porcelain"), "");
});
