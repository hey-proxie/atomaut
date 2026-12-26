/**
 * no-token: gh -- the trees' names carry no row number, so no claim is read from GitHub
 *
 * HEY-84: A TICKET-MODE WORKTREE IS HELD WHILE THE BOARD'S QUEUE STILL HAS ITS TICKET. Such a tree carries no `.a11y-owner` stamp and no row claim,
 * so the ten-minute activity window was its only guard: the hourly prune removed the tree of a worker that ran a long benchmark, and of a finished
 * run whose review round was still to come. Every tree here is a folder of a primary held in memory; none of them can reach this checkout.
 * The command turning the hold on is `prune-worktrees/prune-worktrees-command.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { ACTIVITY_WINDOW_MS, formatAppliedReport, pruneWorktrees, ticketHoldFrom } from "../../prune-worktrees-program.ts";
import { memoryRepository } from "../../prune-worktrees/worktree-git-memory.ts";
import { isLive, SETTLED } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { ticketWorktreeHold } from "../../ticket-mode/worktree-ready/worktree-hold.ts";
import { REMOVAL_LOG_ENV } from "../../worktree/worktree-removal.ts";
import type { PruneOptions, QueueEntry, Shape } from "./prune-worktrees-ticket-hold.types.ts";

const BASE = realpathSync(temporaryDirectoryForFile("prune-ticket-hold-"));
process.env[REMOVAL_LOG_ENV] = join(BASE, "worktree-removals");

const NOBODY_CLAIMS = () => ({ refused: false as const });
const IDLE = () => Date.now() + ACTIVITY_WINDOW_MS + 60_000;

const UNSETTLED: QueueEntry = { key: "HEY-1", phase: "finished", trackerState: "started" };
const COMPLETED: QueueEntry = { key: "HEY-1", phase: "finished", trackerState: "completed" };

for (const shape of ["merged", "ahead"] as const) {
  test(`an unsettled ticket's ${shape} tree is reported held and stays on disk, in a dry run and an applied one`, () => {
    for (const dryRun of [true, false]) assertHeld(shape, { dryRun });
  });

  test(`the same ${shape} tree is removed once its ticket is completed, or is not on the queue`, () => {
    for (const entries of [[COMPLETED], []]) assertRemoved(shape, entries);
  });
}

test("the report's heading claims no session stamp for a tree that its ticket holds", () => {
  const text = formatAppliedReport(pruneWithQueue(ticketTree("merged"), [UNSETTLED], { dryRun: false }));
  assert.match(text, /refused 1 HELD worktree\(s\) -- each line says what holds it/);
  assert.doesNotMatch(text, /stamped by a session/);
});

test("ticket settings that cannot be read turn the hold off, and say so in one line", async () => {
  const { hold, notice } = await ticketHoldFrom({ ATOMAUT_HOST: join(BASE, "no-such-host.json") });
  assert.equal(hold(join(BASE, "anything")), null);
  assert.ok(notice !== null, "unreadable ticket settings say why the hold is off");
  assert.match(notice, /^ticket worktrees: not held \(ticket settings unreadable: .*no-such-host\.json/);
  assert.ok(!notice.includes("\n"));
});

/** The unsettled ticket's tree of `shape` is held and left on disk by the prune that `options` describe. */
function assertHeld(shape: Shape, options: PruneOptions) {
  const made = ticketTree(shape);
  const report = pruneWithQueue(made, [UNSETTLED], options);
  assert.deepEqual(report.removed, []);
  assert.deepEqual(report.held.map((r) => r.path), [made.tree]);
  assert.match(report.held[0].reason, /ticket HEY-1 is on the board's queue/);
  assert.ok(existsSync(made.tree));
}

/** With a queue of `entries`, the tree of `shape` is removed. */
function assertRemoved(shape: Shape, entries: QueueEntry[]) {
  const made = ticketTree(shape);
  const report = pruneWithQueue(made, entries, { dryRun: false });
  assert.deepEqual(report.removed.map((r) => r.path), [made.tree]);
  assert.deepEqual(report.held, []);
  assert.ok(!existsSync(made.tree));
}

/** The prune of `made`'s primary, with the hold built from a queue of `entries`, over trees idle past the activity window; `options` say whether it is a dry run. */
function pruneWithQueue(made: ReturnType<typeof ticketTree>, entries: QueueEntry[], options: PruneOptions) {
  const queuePath = writeQueue(made.scratch, entries);
  const ticketHold = ticketWorktreeHold({ worktreeRoot: made.root, queuePath, settled: SETTLED, isLive });
  return pruneWorktrees(made.primary, { git: made.git, now: IDLE(), claim: NOBODY_CLAIMS, removeByRef: true, ticketHold, ...options });
}

/**
 * A queue file of `entries` in `directory`, and its path.
 * @param directory the directory the queue file is written into
 * @param entries the queue entries to write
 */
function writeQueue(directory: string, entries: QueueEntry[]) {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "queue.json");
  writeFileSync(path, JSON.stringify({ entries: entries.map(({ key, ...rest }) => ({ ticket: { key }, ...rest })) }));
  return path;
}

/** A primary checkout with `origin/main`, and one ticket's tree of `shape` under a worktree root. */
function ticketTree(shape: Shape) {
  const repository = memoryRepository();
  const root = join(repository.root, "worktrees");
  const tree = repository.addTree("worktrees/HEY-1/repo-a", { branch: "ticket-branch" });
  if (shape === "ahead") {
    repository.write(tree, "work.txt", "unpushed work\n");
    repository.commit(tree);
  }
  return { scratch: repository.root, primary: repository.root, root, tree, git: repository.git };
}
