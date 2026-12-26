// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- real git, in repositories this file builds in its own temporary directory; nothing reaches a network remote
/**
 * A conflicting merge of a blocker's branch with real git and the real `git` seam: its files are named and the branch is left as it was.
 * `stack-rebase.test.ts` holds every case over the in-memory git.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { mergeBaseIn } from "./stack-rebase.ts";

const root = temporaryDirectoryForFile("stack-conflict-e2e-");
after(() => rmSync(root, { recursive: true, force: true }));
const clone = join(root, "clone");
const run = (cwd: string, ...commandArguments: string[]) => fixtureGit(cwd, ...commandArguments).trim();

/** Commits `text` to `blocker.txt` on `branch` of the clone, and pushes it. Takes `branch`, `text`. */
function pushed(branch: string, text: string): void {
  writeFileSync(join(clone, "blocker.txt"), text);
  run(clone, "add", "blocker.txt");
  run(clone, "commit", "-q", "-m", branch);
  run(clone, "push", "-q", "origin", branch);
}

test("real git: a conflicting merge is aborted and names its files", async () => {
  run(root, "init", "-q", "--bare", "-b", "main", join(root, "origin.git"));
  run(root, "clone", "-q", join(root, "origin.git"), clone);
  run(clone, "checkout", "-q", "-b", "blocker");
  pushed("blocker", "one\n");
  const base = { branch: "blocker", sha: run(clone, "rev-parse", "HEAD") };
  run(clone, "checkout", "-q", "-b", "ticket");
  pushed("ticket", "ours\n");
  run(clone, "checkout", "-q", "blocker");
  pushed("blocker", "theirs\n");
  run(clone, "checkout", "-q", "ticket");
  const before = run(clone, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git: defaultGit, worktree: clone, own: "ticket", base });
  assert.deepEqual(result, { ok: false, reason: "conflicted in blocker.txt", conflict: ["blocker.txt"] });
  assert.equal(run(clone, "rev-parse", "HEAD"), before);
  assert.equal(run(clone, "status", "--porcelain"), "");
});
