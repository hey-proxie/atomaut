/**
 * A ticket's worktree: made, reused and reattached over the in-memory git (`claim-git.e2e.test.ts` and `claim-git-history.e2e.test.ts` hold it to real git).
 * `worktree.e2e.test.ts` makes one with real git.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import type { Git } from "./index.types.ts";
import { addWorktree, excludeFromGit, parseDefaultBranch, reuseWorktree, worktreePath } from "./worktree.ts";

const memory = memoryClaimGit();
/**
 * The in-memory git, synchronous for the test's own setup.
 * @param cwd the repository or folder git runs in
 * @param arguments_ the git arguments
 */
const gitSync = (cwd: string, ...arguments_: string[]) => memory.git(cwd, ...arguments_);
/**
 * The same, as the module's asynchronous seam.
 * @param cwd the repository or folder git runs in
 * @param arguments_ the git arguments
 */
const git: Git = async (cwd, arguments_) => memory.git(cwd, ...arguments_);
/**
 * A commit of nothing.
 * @param cwd the folder the commit is made in
 * @param message the commit message
 */
const commit = (cwd: string, message: string) => gitSync(cwd, "commit", "-q", "--allow-empty", "-m", message);

test("the default branch is the one the remote's HEAD names", () => {
  assert.equal(parseDefaultBranch("ref: refs/heads/develop\tHEAD\n4e9bed32\tHEAD\n"), "develop");
  assert.throws(() => parseDefaultBranch("4e9bed32\tHEAD\n"), /named no default branch/);
});

test("a worktree is made on the ticket's branch from the remote's live default, not the clone's stale `origin/HEAD`", async () => {
  const { clone, root } = remoteAndClone();
  assert.equal(gitSync(clone, "symbolic-ref", "refs/remotes/origin/HEAD").trim(), "refs/remotes/origin/main", "POSITIVE CONTROL: the clone's own HEAD is stale");
  const path = worktreePath(root, "NBF-1", "repo-a");
  const made = await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-1-fix" }, git);
  assert.equal(made.base, "develop");
  assert.equal(gitSync(path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-1-fix");
  assert.equal(gitSync(path, "log", "-1", "--format=%s").trim(), "on develop");
});

test("a branch that is checked out somewhere else is refused, naming where, and nothing is created for it", async () => {
  const { clone, root } = remoteAndClone();
  const elsewhere = join(root, "elsewhere");
  gitSync(clone, "worktree", "add", "-q", "-b", "nbf-2-fix", elsewhere);
  const wanted = worktreePath(root, "NBF-2", "repo-a");
  await assert.rejects(addWorktree({ repo: "repo-a", clone, path: wanted, branch: "nbf-2-fix" }, git), new RegExp(`nbf-2-fix is checked out at ${elsewhere}`));
  assert.equal(existsSync(wanted), false, "no worktree was added");
});

test("an existing path is refused", async () => {
  const { clone, root } = remoteAndClone();
  const path = worktreePath(root, "NBF-3", "repo-a");
  await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-3-fix" }, git);
  await assert.rejects(addWorktree({ repo: "repo-a", clone, path, branch: "nbf-3-other" }, git), /already exists/);
});

for (const [how, takeAway] of [
  ["removed by git, as the prune does", (clone: string, path: string) => { gitSync(clone, "worktree", "remove", path); }],
  ["deleted, and still registered", (_clone: string, path: string) => { rmSync(path, { recursive: true }); }],
] as const) {
  test(`a ticket's branch whose folder was ${how} is attached again, with its commits`, async () => {
    const { clone, path } = await treeWithWork();
    takeAway(clone, path);
    const made = await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-6-fix" }, git);
    assert.deepEqual(made, { repo: "repo-a", path, base: "develop", reattached: 1 });
    assert.equal(gitSync(path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-6-fix");
    assert.equal(gitSync(path, "log", "-1", "--format=%s").trim(), "unpushed work");
  });
}

test("a deleted folder that was on a detached HEAD leaves that commit on a ref, and the branch is attached", async () => {
  const { clone, path } = await treeWithWork();
  gitSync(path, "checkout", "-q", "--detach");
  commit(path, "on no branch");
  const head = gitSync(path, "rev-parse", "HEAD").trim();
  rmSync(path, { recursive: true });
  const made = await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-6-fix" }, git);
  assert.equal(made.pinned, `refs/salvage/detached-${head}`);
  assert.equal(gitSync(clone, "rev-parse", `refs/salvage/detached-${head}`).trim(), head);
  assert.equal(gitSync(path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-6-fix");
});

test("a reattached branch that lacks commits of the branch asked for says how many, and is left as it is", async () => {
  const { clone, path, remote } = await treeWithWork();
  gitSync(clone, "worktree", "remove", path);
  remote.commit("blocker", {}, { message: "on blocker" });
  const made = await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-6-fix", from: "blocker" }, git);
  assert.deepEqual(made, { repo: "repo-a", path, base: "blocker", reattached: 1, behind: 1 });
  assert.equal(gitSync(path, "log", "-1", "--format=%s").trim(), "unpushed work");
});

test("a deleted folder is attached again when the worktree root is named through a link, which git records resolved", async () => {
  const { clone, path, root } = await treeWithWork();
  rmSync(path, { recursive: true });
  const link = `${root}-linked`;
  symlinkSync(root, link);
  const made = await addWorktree({ repo: "repo-a", clone, path: worktreePath(link, "NBF-6", "repo-a"), branch: "nbf-6-fix" }, git);
  assert.equal(made.reattached, 1);
});

test("a retry reuses the worktree only when it is on the ticket's branch", async () => {
  const { clone, root } = remoteAndClone();
  const path = worktreePath(root, "NBF-5", "repo-a");
  await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-5-fix" }, git);
  assert.deepEqual(await reuseWorktree({ repo: "repo-a", clone, path, branch: "nbf-5-fix" }, git), { repo: "repo-a", path, base: "develop" });
  await assert.rejects(reuseWorktree({ repo: "repo-a", clone, path, branch: "nbf-5-other" }, git), /not this ticket's earlier run/);
});

test("a generated file is excluded once through the clone's shared exclude, and an ignored one is left alone", async () => {
  const generated = ".ticket-mode-generated";
  const { clone, root } = remoteAndClone();
  const path = worktreePath(root, "NBF-4", "repo-a");
  await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-4-fix" }, git);
  await excludeFromGit(path, generated, { git });
  await excludeFromGit(path, generated, { git });
  const exclude = readFileSync(join(clone, ".git", "info", "exclude"), "utf8");
  assert.equal(exclude.split("\n").filter((line) => line === generated).length, 1);
  const appended: string[] = [];
  await excludeFromGit(path, generated, { git, append: (_p, line) => { appended.push(line); } });
  assert.deepEqual(appended, [], "already ignored, so nothing is appended");
});

test("a worktree stacked on another ticket's work is made from that branch, freshly fetched, and a retry keeps it", async () => {
  const { clone, root, remote } = remoteAndClone();
  remote.commit("nbf-1-fit", {}, { message: "on nbf-1-fit" });
  const path = worktreePath(root, "NBF-2", "repo-a");
  const made = await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-2-zoom", from: "nbf-1-fit" }, git);
  assert.equal(made.base, "nbf-1-fit");
  assert.equal(gitSync(path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-2-zoom");
  assert.equal(gitSync(path, "log", "-1", "--format=%s").trim(), "on nbf-1-fit", "the clone had never fetched that branch");
  const reused = await reuseWorktree({ repo: "repo-a", clone, path, branch: "nbf-2-zoom" }, git);
  assert.equal(reused.path, path);
});

/** A ticket's tree on `nbf-6-fix` with one commit of its own, ready to be taken away. */
async function treeWithWork() {
  const { clone, root, remote } = remoteAndClone();
  const path = worktreePath(root, "NBF-6", "repo-a");
  await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-6-fix" }, git);
  commit(path, "unpushed work");
  return { clone, path, root, remote };
}

/** A remote whose default is `develop` (with a stale `main` beside it), and a clone of it made while its HEAD was still `main`. */
function remoteAndClone() {
  const scratch = realpathSync(temporaryDirectory("ticket-worktree-"));
  const clone = join(scratch, "clone");
  memory.clone(clone, {});
  const remote = memory.remote(clone);
  remote.commit("develop", {}, { message: "on develop", from: "main" });
  remote.setDefault("develop");
  return { clone, remote, root: join(scratch, "worktrees") };
}

test("a path a cut-short run left is refused before git is asked anything", async () => {
  const { clone, root } = remoteAndClone();
  const path = worktreePath(root, "NBF-7", "repo-a");
  mkdirSync(path, { recursive: true });
  const asked: string[][] = [];
  const counting: Git = async (cwd, arguments_) => (asked.push(arguments_), git(cwd, arguments_));
  await assert.rejects(addWorktree({ repo: "repo-a", clone, path, branch: "nbf-7-fix" }, counting), /already exists; a run that was cut short left it/);
  assert.deepEqual(asked, []);
});

test("a step is not made from a worktree with uncommitted work, or on a branch that exists", async () => {
  const { clone, remote, root } = remoteAndClone();
  remote.commit("nbf-8", {}, { message: "step 1" });
  const path = worktreePath(root, "NBF-8", "repo-a");
  await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-8", from: "nbf-8" }, git);
  gitSync(path, "branch", "nbf-8-step-3");
  await assert.rejects(reuseWorktree({ repo: "repo-a", clone, path, branch: "nbf-8-step-3", from: "nbf-8" }, git), /branch nbf-8-step-3 already exists/);
  writeFileSync(join(path, "work.txt"), "not committed\n");
  await assert.rejects(reuseWorktree({ repo: "repo-a", clone, path, branch: "nbf-8-step-2", from: "nbf-8" }, git), /holds uncommitted work on nbf-8/);
  assert.equal(gitSync(path, "rev-parse", "--abbrev-ref", "HEAD").trim(), "nbf-8");
});

test("a line the exclude file already holds is not added again", async () => {
  const { clone, root } = remoteAndClone();
  const path = worktreePath(root, "NBF-9", "repo-a");
  await addWorktree({ repo: "repo-a", clone, path, branch: "nbf-9-fix" }, git);
  const blind: Git = async (cwd, arguments_) => (arguments_[0] === "check-ignore" ? Promise.reject(new Error("not ignored")) : git(cwd, arguments_));
  await excludeFromGit(path, ".generated", { git: blind });
  await excludeFromGit(path, ".generated", { git: blind });
  assert.equal(readFileSync(join(clone, ".git", "info", "exclude"), "utf8"), ".generated\n");
});
