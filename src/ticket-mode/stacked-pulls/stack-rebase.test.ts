/**
 * A stacked branch's record and merge, over the in-memory git. `stack-rebase.e2e.test.ts` makes the merge, the conflict and the refused push with real git.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import { conflictsIn } from "../worker-files/worker-files.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { afterConflictCleared, afterMerge, conflictFeedback, isMergedIn, isMergeDue, mergeBaseIn, parseRemoteHead, protectStack, readStackBase, releaseStack, remoteHead, stackBaseIn, stackRef, writeStackBase } from "./stack-rebase.ts";
import type { CommitContent, CommitContext } from "./stack-rebase.types.ts";

const IDENTITY = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"];

/**
 * The in-memory git (`claim-git.e2e.test.ts` and `claim-git-history.e2e.test.ts` hold it to real git), with a clone, a worker's worktree on the ticket's own
 * branch, made from a blocker's branch the way `ticket:worktree --from` makes it, and `origin`'s side of both. Returns each, and the commit branched at.
 */
function stackedWorktree() {
  const root = temporaryDirectory("stack-merge-");
  const memory = memoryClaimGit();
  const clone = join(root, "clone");
  memory.clone(clone, { "base.txt": "base\n" });
  const origin = memory.remote(clone);
  const sha = origin.commit("blocker", { "blocker.txt": "one\n" }, { message: "blocker: first" });
  const worktree = join(root, "worktree");
  const run = (cwd: string, ...commandArguments: string[]) => memory.git(cwd, ...commandArguments).trim();
  run(clone, "fetch", "--quiet", "origin");
  run(clone, "worktree", "add", "-q", "-b", "ticket", worktree, "origin/blocker");
  commit({ run, cwd: worktree }, "ticket.txt", { text: "ticket\n", message: "ticket: its work" });
  run(worktree, "push", "-q", "origin", "HEAD:ticket");
  const git: Git = async (cwd, commandArguments) => memory.git(cwd, ...commandArguments);
  return { memory, origin, run, git, clone, worktree, base: { branch: "blocker", sha } };
}

function commit({ run, cwd }: CommitContext, file: string, { text, message }: CommitContent): string {
  writeFileSync(join(cwd, file), text);
  run(cwd, "add", file);
  run(cwd, ...IDENTITY, "commit", "-q", "-m", message);
  return run(cwd, "rev-parse", "HEAD");
}

type Stacked = ReturnType<typeof stackedWorktree>;

/**
 * The blocker's branch moves: `text` is pushed to its `blocker.txt`. Returns the new head.
 * @param origin the remote
 * @param text the content of `blocker.txt` in the new commit
 */
const moveBlocker = (origin: Stacked["origin"], text: string) => origin.commit("blocker", { "blocker.txt": text }, { message: "blocker: review fix" });

/** The run's own edit to `blocker.txt`, pushed, and the blocker's edit to the same line after it: a merge of the blocker's branch into the run conflicts. Returns the blocker's head. Takes `run`, `worktree`, `origin`. */
const conflictingEdits = ({ run, worktree, origin }: Stacked) => {
  commit({ run, cwd: worktree }, "blocker.txt", { text: "ours\n", message: "ticket: edits the blocker's file" });
  run(worktree, "push", "-q", "origin", "HEAD:ticket");
  return moveBlocker(origin, "theirs\n");
};

test("A11-116: a remote head is the sha of its exact branch, and no pushed branch names none", () => {
  const sha = "a".repeat(40);
  assert.equal(parseRemoteHead(`${sha}\trefs/heads/nbf-1-fit\n`, "nbf-1-fit"), sha);
  assert.equal(parseRemoteHead("", "nbf-1-fit"), null, "not pushed: nothing is listed");
  assert.equal(parseRemoteHead(`${sha}\trefs/heads/other\n`, "nbf-1-fit"), null, "another branch is not this one");
  assert.equal(parseRemoteHead("not a sha\trefs/heads/nbf-1-fit\n", "nbf-1-fit"), null, "a line that is no commit is no head");
});

test("A11-150: a stacked run is merged when its blocker's branch is at another head, and not when it is at the one it has merged in, or the one a merge conflicted against", () => {
  const sha = "1".repeat(40);
  const moved = "2".repeat(40);
  assert.equal(isMergeDue({ sha }, sha), false, "the branch has not moved");
  assert.equal(isMergeDue({ sha }, null), false, "a branch not pushed has nothing to merge");
  assert.equal(isMergeDue({ sha }, moved), true, "a grown or rewritten branch is due");
  assert.equal(isMergeDue({ sha, conflict: { head: moved, files: ["a.ts"] } }, moved), false, "a conflict against this head is not merged again");
  assert.equal(isMergeDue({ sha, conflict: { head: moved, files: ["a.ts"] } }, "3".repeat(40)), true, "a new head is merged");
});

test("A11-116: the record of a stacked branch is written by ticket:worktree and read back, and anything else reads as none", async () => {
  const directory = temporaryDirectory("stack-base-file-");
  const path = join(directory, "tickets", "NBF-1", "stack-base.json");
  assert.equal(await readStackBase(path), null, "no file, no base");
  writeStackBase(path, { repo: "agent-org", branch: "nbf-1-fit", sha: "b".repeat(40) });
  assert.deepEqual(await readStackBase(path), { repo: "agent-org", branch: "nbf-1-fit", sha: "b".repeat(40) });
  writeFileSync(path, "{\"repo\": 3}");
  assert.equal(await readStackBase(path), null, "a record of the wrong shape is none");
  writeFileSync(path, "not json");
  assert.equal(await readStackBase(path), null, "a file that is not JSON is none");
});

test("A11-116: a rebase reads the stacked branch the queue holds now, falling back to the one it started from", () => {
  const started = { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: "1".repeat(40) };
  const queue = { entries: [{ ticket: { key: "NBF-2" }, phase: "finished", stackBase: { ...started, seen: "2".repeat(40) } }] } as never;
  assert.equal(stackBaseIn(queue, "NBF-2", started).seen, "2".repeat(40), "what the queue holds, not a copy from before");
  assert.equal(stackBaseIn(queue, "NBF-9", started), started, "a run the queue does not hold keeps the one it had");
});

test("A11-116: the base a stacked run keeps reachable is named by its run and its blocker", () => {
  assert.equal(stackRef("NBF-9", "NBF-1"), "refs/agent-org/stack/NBF-9/NBF-1");
});

test("A11-150: a blocker's branch that moved is merged into the run's branch and pushed plainly: the run's own commit stays, and the blocker's new head is its second parent", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const ticketBefore = run(worktree, "rev-parse", "HEAD");
  const head = moveBlocker(origin, "one\ntwo\n");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.deepEqual(result, { ok: true, from: base.sha, to: head, moved: true, pushed: { from: ticketBefore, to: origin.head("ticket") } },
    "A11-153: the merge says which commit the run's branch moved from and to, as the remote now holds it");
  assert.equal(run(worktree, "rev-parse", "HEAD^1"), ticketBefore, "the run's own commit is the first parent");
  assert.equal(run(worktree, "rev-parse", "HEAD^2"), head, "the blocker's new head is merged in");
  assert.equal(origin.head("ticket"), run(worktree, "rev-parse", "HEAD"), "the run's own branch is pushed");
  assert.equal(origin.head("blocker"), head, "the blocker's branch is untouched by the run");
});

test("A11-150: a blocker's branch the run already has merges to nothing, and nothing is pushed", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.deepEqual(result, { ok: true, from: base.sha, to: base.sha, moved: false });
  assert.equal(run(worktree, "rev-parse", "HEAD"), before, "no merge commit is made");
  assert.equal(origin.head("ticket"), before, "and nothing is pushed");
});

test("A11-150: a merge that conflicts is aborted, names its files, and leaves the run's branch as it was", async () => {
  const stacked = stackedWorktree();
  const { run, git, worktree, base } = stacked;
  conflictingEdits(stacked);
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.deepEqual(result, { ok: false, reason: "conflicted in blocker.txt", conflict: ["blocker.txt"] });
  assert.equal(run(worktree, "rev-parse", "HEAD"), before, "the branch is untouched");
  assert.equal(run(worktree, "status", "--porcelain"), "", "no merge is left in progress");
});

test("A11-150: a push the remote refuses puts the run's branch back where it was before the merge", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  moveBlocker(origin, "one\ntwo\n");
  origin.refuse("refused by the test");
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.reason, /^was refused by the remote: /);
  assert.equal(run(worktree, "rev-parse", "HEAD"), before, "the branch is put back where it was");
});

/** A commit pushed to the run's branch from another clone, after the worktree was made: someone else moving the branch. Its sha. Takes `origin`. */
const pushFromElsewhere = (origin: Stacked["origin"]): string => origin.commit("ticket", { "other.txt": "elsewhere\n" }, { message: "ticket: pushed from elsewhere" });

test("#2059: a run's branch that the remote moved on is caught up first: the merge is made on the remote's head, so the other commit stays and the push is accepted", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const otherHead = pushFromElsewhere(origin);
  const head = moveBlocker(origin, "one\ntwo\n");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.ok ? result.pushed?.from : undefined, otherHead, "the merge was made on the remote's head, not the stale one");
  assert.equal(run(worktree, "rev-parse", "HEAD^1"), otherHead, "the other commit is the merge's first parent: nothing is overwritten");
  assert.equal(run(worktree, "rev-parse", "HEAD^2"), head, "the blocker's new head is merged in");
  assert.equal(origin.head("ticket"), run(worktree, "rev-parse", "HEAD"), "and pushed plainly");
});

test("A11-150: a run's branch that the remote moved on while the worktree holds a commit of its own is never overwritten: the push is refused and both commits stay", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const otherHead = pushFromElsewhere(origin);
  const local = commit({ run, cwd: worktree }, "local.txt", { text: "here\n", message: "ticket: not pushed" });
  moveBlocker(origin, "one\ntwo\n");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.reason, /^was refused by the remote: /, "a plain push is not a forced one");
  assert.equal(origin.head("ticket"), otherHead, "the other commit is still the branch's head");
  assert.equal(run(worktree, "rev-parse", "HEAD"), local, "and the worktree's own commit is put back, not dropped");
});

test("A11-150: the record after a merge keeps the merge for the board; a conflict is recorded against its head, and a failure keeps the branch to be tried again", () => {
  const record = { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: "1".repeat(40), seen: "2".repeat(40) };
  const done = afterMerge(record, "2".repeat(40), { result: { ok: true, from: "1".repeat(40), to: "2".repeat(40), moved: true }, now: 7 });
  assert.deepEqual(done, { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: "2".repeat(40), merged: { from: "1".repeat(40), to: "2".repeat(40), at: 7 } },
    "branched from the new head now, and nothing is left seen");
  const conflicted = afterMerge(record, "2".repeat(40), { result: { ok: false, reason: "conflicted in src/a.ts", conflict: ["src/a.ts"] }, now: 7 });
  assert.deepEqual(conflicted, { ...record, conflict: { head: "2".repeat(40), files: ["src/a.ts"] } }, "still at the old commit, conflicted against the new head");
  const capped = afterMerge(record, "2".repeat(40), { result: { ok: false, reason: "conflicted in src/a.ts", conflict: ["src/a.ts"] }, now: 7, capped: 3 });
  assert.deepEqual(capped.conflict, { head: "2".repeat(40), files: ["src/a.ts"], capped: 3 }, "the cap the board reached is kept with it");
  const refused = afterMerge(record, "2".repeat(40), { result: { ok: false, reason: "was refused by the remote: x" }, now: 7 });
  assert.deepEqual(refused, { ...record, seen: "2".repeat(40) }, "a failure that is not a conflict is not sticky: the next sweep tries again");
});

test("A11-150: a record a rebase wrote is read as a merge: its failed head is merged once more, and the record is written as a merge after", () => {
  const legacy = { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: "1".repeat(40), seen: "2".repeat(40), rebased: { from: "0".repeat(40), to: "1".repeat(40), at: 3 },
    failed: { head: "2".repeat(40), reason: "conflicted in a.ts" } };
  assert.equal(isMergeDue(legacy, "2".repeat(40)), true, "a failure is not a conflict, so the head it failed against is merged again");
  const done = afterMerge(legacy, "2".repeat(40), { result: { ok: true, from: "1".repeat(40), to: "2".repeat(40), moved: true }, now: 7 });
  assert.deepEqual(done, { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: "2".repeat(40), merged: { from: "1".repeat(40), to: "2".repeat(40), at: 7 } },
    "the rebase and its failure are dropped");
});

test("A11-150: a conflicting merge's round is started with a conflict line for each pull request, which the round reads as a conflict, and the blocker and its files", () => {
  const feedback = conflictFeedback(["https://github.com/x/r/pull/1"], { key: "NBF-1", branch: "nbf-1-fit" }, { files: ["src/install/doctor.ts"] });
  assert.equal(feedback, "https://github.com/x/r/pull/1 conflicts with its base branch nbf-1-fit.\nMerging NBF-1's branch `nbf-1-fit` conflicted in src/install/doctor.ts.");
  assert.equal(conflictsIn(feedback), "https://github.com/x/r/pull/1 conflicts with its base branch nbf-1-fit.", "the round names its conflict as one");
});

test("A11-150: a conflict a worker's round resolved by hand is cleared once its head is in the run's branch, and not before", async () => {
  const stacked = stackedWorktree();
  const { run, git, worktree, base } = stacked;
  const head = conflictingEdits(stacked);
  const record = { key: "NBF-1", repo: "agent-org", branch: "blocker", sha: base.sha, conflict: { head, files: ["blocker.txt"] } };
  const merged = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(merged.ok, false);
  assert.equal(await isMergedIn({ git, worktree, head }), false, "the head is not in the branch yet");
  assert.throws(() => run(worktree, ...IDENTITY, "merge", "--no-edit", "origin/blocker"), "its own merge conflicts too");
  writeFileSync(join(worktree, "blocker.txt"), "both\n");
  run(worktree, "add", "blocker.txt");
  run(worktree, ...IDENTITY, "commit", "-q", "--no-edit");
  run(worktree, "push", "-q", "origin", "HEAD:ticket");
  assert.equal(await isMergedIn({ git, worktree, head }), true, "the head is in the branch now");
  assert.deepEqual(afterConflictCleared(record), { key: "NBF-1", repo: "agent-org", branch: "blocker", sha: head }, "branched from that head, and no conflict is named");
});

test("A11-150: a merge with no git identity of its own is committed as the run's own last commit was", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  moveBlocker(origin, "one\ntwo\n");
  origin.forgetIdentity();
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(run(worktree, "log", "-1", "--format=%cn", "HEAD"), "t", "the merge commit keeps the committer of the run's own commit");
  assert.equal(run(worktree, "log", "-1", "--format=%ce", "HEAD"), "t@example.invalid", "and its email");
});

test("A11-116: a stacked branch is read from its remote, and its base is kept reachable and released with its run", async () => {
  const { origin, run, git, clone, base } = stackedWorktree();
  assert.equal(await remoteHead(git, clone, base.branch), origin.head("blocker"));
  assert.equal(await remoteHead(git, clone, "not-pushed"), null);
  const ref = stackRef("NBF-9", "NBF-1");
  await protectStack(git, clone, { ref, sha: base.sha });
  assert.equal(run(clone, "rev-parse", ref), base.sha, "the base commit is kept reachable in the clone");
  await releaseStack(git, clone, ref);
  assert.equal(run(clone, "for-each-ref", ref), "", "and released once its run is settled");
});

test("A11-150: no source says a person resolves a stacked branch's conflict", () => {
  const phrase = ["a person", "resolves it"].join(" ");
  const source = fileURLToPath(new URL("../../", import.meta.url));
  const saying = readdirSync(source, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .filter((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8").includes(phrase));
  assert.deepEqual(saying.map((entry) => entry.name), [], "no file under src/ says it");
});

/** A git that always fails with a message that is not about the repository. */
const failingGit: Git = async () => { throw new Error("fatal: not a repository"); };

test("A11-116: a git that cannot run is an error the sweep reports, not a head", async () => {
  await assert.rejects(remoteHead(failingGit, "/nowhere", "blocker"), /not a repository/);
});

test("a blocker's branch that cannot be fetched is said, and nothing is merged or pushed", async () => {
  const { origin, run, git, worktree, base } = stackedWorktree();
  const before = run(worktree, "rev-parse", "HEAD");
  const result = await mergeBaseIn({ git, worktree, own: "ticket", base: { ...base, branch: "gone" } });
  assert.match(result.ok ? "" : result.reason, /^could not fetch gone: /);
  assert.deepEqual([run(worktree, "rev-parse", "HEAD"), origin.head("ticket")], [before, before]);
});
