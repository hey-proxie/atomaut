/**
 * A stacked branch's record and merge, over the in-memory git. `stack-rebase.e2e.test.ts` makes the merge, the conflict and the refused push with real git.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { conflictsIn } from "../worker-files/worker-files.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { afterMerge, conflictFeedback, isMergeDue, parseRemoteHead, protectStack, releaseStack, remoteHead, stackBaseIn, stackRef } from "./stack-rebase.ts";
import { stackedWorktree } from "./stacked-worktree.test.support.ts";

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

test("A11-116: a rebase reads the stacked branch the queue holds now, falling back to the one it started from", () => {
  const started = { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: "1".repeat(40) };
  const queue = { entries: [{ ticket: { key: "NBF-2" }, phase: "finished", stackBase: { ...started, seen: "2".repeat(40) } }] } as never;
  assert.equal(stackBaseIn(queue, "NBF-2", started).seen, "2".repeat(40), "what the queue holds, not a copy from before");
  assert.equal(stackBaseIn(queue, "NBF-9", started), started, "a run the queue does not hold keeps the one it had");
});

test("A11-116: the base a stacked run keeps reachable is named by its run and its blocker", () => {
  assert.equal(stackRef("NBF-9", "NBF-1"), "refs/agent-org/stack/NBF-9/NBF-1");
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
