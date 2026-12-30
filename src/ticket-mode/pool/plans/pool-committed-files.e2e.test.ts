// @ts-check
/**
 * What a run's worktree holds, read by real git from real repositories: these start programs, because git's own answers are the subject. What the read does with an answer is unit tested in
 * `pool-committed-files.test.ts`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { present } from "../../../lib/present.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { holderClaimOf } from "../../board-view/file-holds/overlap-hold/claims.ts";
import { readCommittedFiles, takeWorktreesToRead } from "../../pool-start/pool-overlap.ts";
import { enqueue } from "../../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting, resumeQueue } from "../../queue/queue-transitions.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { defaultGit } from "../../worktree-ready/worktree.ts";
import type { PoolContext } from "../pool-context.types.ts";
import type { TemporaryBody, WorktreeCommit } from "./pool-committed-files.types.ts";

const REPO = "agent-org";
/**
 * Orders strings by their code units, as the default sort does.
 * @param left the string that comes first
 * @param right the string it is compared with
 */
const compareCodeUnits = (left: string, right: string): number => (left < right ? -1 : Number(left > right));
const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const git = (cwd: string, ...arguments_: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...arguments_], { cwd, encoding: "utf8", env: sandboxGitEnvironment() });

/** A queue with A11-444 running (its repository known) beside A11-450 queued, and a context that reads worktrees under `root`. */
function setup(root: string) {
  const choice = { model: "opus", effort: "high" };
  let queue = resumeQueue(enqueue(emptyQueue(2), [ticket("A11-444"), ticket("A11-450")], { choice, now: 1 }));
  queue = markRunning(markStarting(queue, "A11-444", { now: 2 }), "A11-444", { workspace: "w1", pane: "w1:p1" });
  queue = { ...queue, entries: queue.entries.map((entry) => ({ ...entry, projectRepo: REPO })) };
  let held = queue;
  const context = {
    store: { get: () => held, set: (next: typeof held) => { held = next; } },
    settings: { worktreeRoot: root, stateDir: join(root, "state"), clones: { [REPO]: join(root, "clone") }, planner: null },
    git: defaultGit, readMs: 10_000, now: () => 1_000_000, recordSaid: new Set<string>(),
  } as unknown as PoolContext;
  return { ctx: context, entry: (key: string) => present(held.entries.find((each) => each.ticket.key === key), "the queue entry of a ticket key") };
}

/**
 * A worktree of A11-444 on `branch`, branched from `origin/main` of a bare remote, with `commit` run in it.
 * @param root the scratch folder the remote, the seed and the worktree are made in
 * @param commit writes and commits what the worktree holds, given its path
 */
function worktreeWith(root: string, commit: WorktreeCommit): void {
  const remote = join(root, "remote.git");
  const seed = join(root, "seed");
  git(root, "init", "--bare", "-b", "main", remote);
  mkdirSync(seed);
  git(seed, "init", "-b", "main");
  writeFileSync(join(seed, "README.md"), "x\n");
  git(seed, "add", ".");
  git(seed, "commit", "-m", "init");
  git(seed, "push", remote, "main");
  const worktree = join(root, "A11-444", REPO);
  mkdirSync(join(root, "A11-444"));
  git(root, "clone", remote, worktree);
  git(worktree, "checkout", "-b", "a11-444");
  commit(worktree);
}

const inTemporary = (body: TemporaryBody) => async () => {
  const root = mkdtempSync(join(tmpdir(), "a11-452-"));
  try { await body(root); } finally { rmSync(root, { recursive: true, force: true }); }
};

test("A11-452: the files a run's worktree committed beyond the default branch are recorded, and held in place of its repository", inTemporary(async (root) => {
  worktreeWith(root, (worktree) => {
    mkdirSync(join(worktree, "src"));
    writeFileSync(join(worktree, "src", "a.ts"), "a\n");
    writeFileSync(join(worktree, "README.md"), "changed\n");
    git(worktree, "add", ".");
    git(worktree, "commit", "-m", "work");
  });
  const { ctx, entry } = setup(root);
  assert.deepEqual(takeWorktreesToRead(ctx).map((run) => run.ticket.key), ["A11-444"], "a run at work, with a run queued in its repository, is read");
  await readCommittedFiles(ctx, [entry("A11-444")]);
  assert.deepEqual([...present(entry("A11-444").committedFiles, "the committed files of A11-444")].toSorted(compareCodeUnits), [`${REPO}:README.md`, `${REPO}:src/a.ts`]);
  assert.deepEqual(holderClaimOf(entry("A11-444") as never).repoWide, null);
}));

test("A11-533: files changed and not committed, and new files, are held too, so a run that waits on a person with edits it did not commit still holds them", inTemporary(async (root) => {
  worktreeWith(root, (worktree) => {
    writeFileSync(join(worktree, "README.md"), "edited, not committed\n");
    mkdirSync(join(worktree, "src"));
    writeFileSync(join(worktree, "src", "new.ts"), "new\n");
  });
  const { ctx, entry } = setup(root);
  await readCommittedFiles(ctx, [entry("A11-444")]);
  assert.deepEqual([...present(entry("A11-444").committedFiles, "the committed files of A11-444")].toSorted(compareCodeUnits), [`${REPO}:README.md`, `${REPO}:src/new.ts`]);
}));

test("A11-452: a worktree with no commit records no file, so the run holds its whole repository", inTemporary(async (root) => {
  worktreeWith(root, () => {});
  const { ctx, entry } = setup(root);
  await readCommittedFiles(ctx, [entry("A11-444")]);
  assert.deepEqual(entry("A11-444").committedFiles, [], "A11-533: read, and empty, not unread");
  assert.equal(holderClaimOf(entry("A11-444") as never).repoWide, REPO);
}));
