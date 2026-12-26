// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every case is given what it reads, and no GitHub account is what this file tests
import { test } from "node:test";
import assert from "node:assert/strict";
import { overlapWait } from "../board-view/overlap-hold.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { gitStandIn } from "../pool/fixtures/git-stand-in.test.support.ts";
import { followOverlaps } from "../pool-start/pool-overlap.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting, recordPaths, resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Ticket } from "../ticket-source/source.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { READ_RETRY_MS } from "../queue/start-reads.ts";
import { GENERATED_TTL_MS, generatedOf, readGenerated, takeGeneratedToRead } from "./read.ts";
import type { Condition } from "./read.types.ts";

const REPO = "agent-org";
const SUPPRESSIONS = `${REPO}:eslint-suppressions.json`;
const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const COMMIT = "a".repeat(40);
const CLONE = "/clone";

/** The git of a clone whose default branch holds the `declaration` as `.agent-org/generated.json` (none when null); no clone is there once `gone` says so, nor in any other folder. */
const cloneHolding = (declaration: string | null, gone: Condition = () => false) => gitStandIn((cwd) => {
  if (cwd !== CLONE || gone()) return undefined;
  const files: Record<string, string> = declaration === null ? {} : { [".agent-org/generated.json"]: declaration };
  return { head: COMMIT, branch: "main", refs: { "origin/HEAD": COMMIT }, files };
});

/** A queue of A11-1 running and A11-2 queued, both in `REPO` and both planned on the suppressions file, and a pool over the clone `git` answers for, whose time is the `clock`. */
function pool(git: Git = gitStandIn()) {
  const clock = { at: 1_000_000 };
  const tickets = [ticket("A11-1"), ticket("A11-2")];
  const enqueued = enqueue(emptyQueue(2), tickets, { choice: { model: "opus", effort: "high" }, now: 1 });
  const planned = recordPaths(resumeQueue(enqueued), new Map([["A11-1", [SUPPRESSIONS]], ["A11-2", [SUPPRESSIONS]]]));
  const queue = markRunning(markStarting(planned, "A11-1", { now: 2 }), "A11-1", { workspace: "w1", pane: "w1:p1" });
  let held = { ...queue, entries: queue.entries.map((entry) => ({ ...entry, projectRepo: REPO, regionPaths: [] })) };
  const context = { store: { get: () => held, set: (next: typeof held) => { held = next; } }, settings: { clones: { [REPO]: CLONE } }, git, readMs: 10_000, now: () => clock.at, recordSaid: new Set<string>() } as unknown as PoolContext;
  return { ctx: context, clock, entries: () => held.entries };
}

const DECLARED = JSON.stringify({ generated: [{ path: "eslint-suppressions.json", regenerate: "npx eslint --prune-suppressions src" }] });

test("A11-558: the board reads the declaration from the clone's default branch, and a pass then stamps it on each run, so the two tickets no longer hold each other", async () => {
  const { ctx, entries } = pool(cloneHolding(DECLARED));
  assert.equal(overlapWait(entries()[1], entries())?.key, "A11-1", "before the read, the shared file holds the second ticket");
  assert.deepEqual(takeGeneratedToRead(ctx), [REPO]);
  await readGenerated(ctx, [REPO]);
  assert.deepEqual(generatedOf(ctx, REPO), [{ path: "eslint-suppressions.json", regenerate: "npx eslint --prune-suppressions src" }]);
  followOverlaps(ctx);
  assert.deepEqual(entries().map(({ generated }) => generated), [[SUPPRESSIONS], [SUPPRESSIONS]]);
  assert.equal(overlapWait(entries()[1], entries()), null);
});

test("A11-558: a repository with no declaration has no generated files, and the overlap holds as before", async () => {
  const { ctx, entries } = pool(cloneHolding(null));
  await readGenerated(ctx, [REPO]);
  followOverlaps(ctx);
  assert.deepEqual(generatedOf(ctx, REPO), []);
  assert.equal(entries()[0].generated, undefined);
  assert.equal(overlapWait(entries()[1], entries())?.key, "A11-1");
});

test("A11-558: a refused declaration counts as none, and is said once for its reason", async () => {
  const { ctx, entries } = pool(cloneHolding(JSON.stringify({ generated: [{ path: "src/", regenerate: "x" }] })));
  await readGenerated(ctx, [REPO]);
  await readGenerated(ctx, [REPO]);
  followOverlaps(ctx);
  assert.deepEqual(generatedOf(ctx, REPO), []);
  assert.equal(overlapWait(entries()[1], entries())?.key, "A11-1", "every file counts");
  assert.equal([...ctx.recordSaid].filter((said) => said.startsWith(`generated:${REPO}:`)).length, 1, "one line for the repository and the reason");
});

test("A11-558: a clone that cannot be read counts as none too", async () => {
  const { ctx } = pool();
  await readGenerated(ctx, [REPO]);
  assert.deepEqual(generatedOf(ctx, REPO), []);
});

test("A11-558: a stamp that dropped out of the declaration is dropped from the runs, and a declaration is read again only after ten minutes", async () => {
  let isDeleted = false;
  const { ctx, clock, entries } = pool(cloneHolding(DECLARED, () => isDeleted));
  assert.deepEqual(takeGeneratedToRead(ctx), [REPO]);
  assert.deepEqual(takeGeneratedToRead(ctx), [], "a read that is out is not asked for again");
  await readGenerated(ctx, [REPO]);
  followOverlaps(ctx);
  clock.at += GENERATED_TTL_MS - 1;
  assert.deepEqual(takeGeneratedToRead(ctx), [], "kept for ten minutes");
  clock.at += 1;
  assert.deepEqual(takeGeneratedToRead(ctx), [REPO]);
  isDeleted = true;
  await readGenerated(ctx, [REPO]);
  followOverlaps(ctx);
  assert.deepEqual(entries().map(({ generated }) => generated), [undefined, undefined], "a declaration that can no longer be read leaves every file counting");
});

test("A11-558: a read that failed is asked again after the retry time, and not after ten minutes", async () => {
  const { ctx, clock } = pool();
  assert.deepEqual(takeGeneratedToRead(ctx), [REPO]);
  await readGenerated(ctx, [REPO]);
  clock.at += READ_RETRY_MS - 1;
  assert.deepEqual(takeGeneratedToRead(ctx), []);
  clock.at += 1;
  assert.deepEqual(takeGeneratedToRead(ctx), [REPO]);
});

test("A11-558: only the repositories of queued and live runs, and of runs with a pull request open, are read", () => {
  const { ctx, entries } = pool();
  ctx.store.set({ ...ctx.store.get(), entries: entries().map((entry) => ({ ...entry, phase: "finished" })) });
  assert.deepEqual(takeGeneratedToRead(ctx), [], "a finished run with no pull request open is not");
});
