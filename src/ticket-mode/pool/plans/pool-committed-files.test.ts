// @ts-check
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { holderClaimOf } from "../../board-view/file-holds/overlap-hold/claims.ts";
import { readCommittedFiles, takeWorktreesToRead } from "../../pool-start/pool-overlap.ts";
import { enqueue } from "../../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting, resumeQueue } from "../../queue/queue-transitions.ts";
import { recordCommittedFiles } from "../../queue/waits/queue-overlap-stack.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { gitStandIn } from "../fixtures/git-stand-in.test.support.ts";
import type { Repository } from "../fixtures/git-stand-in.test.support.types.ts";
import type { PoolContext } from "../pool-context.types.ts";
import type { TemporaryBody } from "./pool-committed-files.types.ts";

const REPO = "agent-org";
const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

/** The committed files read for A11-444 through a git that answers from `repository`, in a worktree folder under `root` that holds only its `.git`. */
async function readWith(root: string, repository: Repository) {
  mkdirSync(join(root, "A11-444", REPO, ".git"), { recursive: true });
  const { ctx, entry } = setup(root);
  await readCommittedFiles({ ...ctx, git: gitStandIn(() => repository) } as PoolContext, [entry("A11-444")]);
  return entry("A11-444").committedFiles;
}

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
    git: gitStandIn(), readMs: 10_000, now: () => 1_000_000, recordSaid: new Set<string>(),
  } as unknown as PoolContext;
  return { ctx: context, entry: (key: string) => present(held.entries.find((each) => each.ticket.key === key), "the queue entry of a ticket key") };
}

const inTemporary = (body: TemporaryBody) => async () => {
  const root = mkdtempSync(join(tmpdir(), "a11-452-"));
  try { await body(root); } finally { rmSync(root, { recursive: true, force: true }); }
};

test("A11-452: a worktree that cannot be read clears what it held, says so once, and the run holds its whole repository", inTemporary(async (root) => {
  const { ctx, entry } = setup(root);
  await readCommittedFiles(ctx, [entry("A11-444")]);
  assert.equal(entry("A11-444").committedFiles, undefined, "no worktree folder");
  mkdirSync(join(root, "A11-444", REPO, ".git"), { recursive: true });
  await readCommittedFiles(ctx, [entry("A11-444")]);
  assert.equal(entry("A11-444").committedFiles, undefined, "a .git that is no repository");
  assert.equal(holderClaimOf(entry("A11-444") as never).repoWide, REPO);
}));

test("A11-452: no worktree is read when no run is queued in its repository, and a run with a pull request is not read", inTemporary(async (root) => {
  const { ctx } = setup(root);
  const alone = { ...ctx, store: { get: () => ({ ...ctx.store.get(), entries: ctx.store.get().entries.filter((each) => each.ticket.key === "A11-444") }), set: () => {} } } as unknown as PoolContext;
  assert.deepEqual(takeWorktreesToRead(alone), []);
}));

test("A11-452: a later read that finds no commit clears the files, and a list that has not changed is no write", () => {
  const { ctx, entry } = setup("/nowhere");
  const queue = ctx.store.get();
  const withFiles = recordCommittedFiles(queue, new Map([["A11-444", [`${REPO}:src/a.ts`]]]));
  assert.deepEqual(withFiles.entries.find((each) => each.ticket.key === "A11-444")?.committedFiles, [`${REPO}:src/a.ts`]);
  assert.equal(recordCommittedFiles(withFiles, new Map([["A11-444", [`${REPO}:src/a.ts`]]])).entries[0], withFiles.entries[0], "same list: the entry is untouched");
  const emptied = recordCommittedFiles(withFiles, new Map([["A11-444", []]]));
  assert.deepEqual(emptied.entries.find((each) => each.ticket.key === "A11-444")?.committedFiles, [], "A11-533: a read with no commit is kept as an empty list");
  assert.equal(recordCommittedFiles(emptied, new Map([["A11-444", null]])).entries.find((each) => each.ticket.key === "A11-444")?.committedFiles, undefined, "an unread worktree keeps none");
  assert.equal(entry("A11-444").committedFiles, undefined);
});

const WORKTREE: Repository = { head: "a".repeat(40), branch: "a11-444", refs: { "origin/main": "b".repeat(40) } };

test("A11-452: a worktree that does not know its default branch as origin/HEAD is diffed from origin/main", inTemporary(async (root) => {
  assert.deepEqual(await readWith(root, { ...WORKTREE, committed: ["src/a.ts"] }), [`${REPO}:src/a.ts`]);
}));

test("A11-533: a file renamed and not committed is held under its new path", inTemporary(async (root) => {
  assert.deepEqual(await readWith(root, { ...WORKTREE, status: ["R  src/new.ts\0src/old.ts"] }), [`${REPO}:src/new.ts`]);
}));
