/**
 * no-token: gh -- real git in repositories this file builds in its own temporary directories; the trees' names carry no row number, so no claim is read from GitHub
 *
 * HEY-84: A TICKET-MODE WORKTREE IS HELD WHILE THE BOARD'S QUEUE STILL HAS ITS TICKET. Such a tree carries no `.a11y-owner` stamp and no row claim,
 * so the ten-minute activity window was its only guard: the hourly prune removed the tree of a worker that ran a long benchmark, and of a finished
 * run whose review round was still to come. Every tree here is a real git worktree under one disposable base; none of them can reach this checkout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { tmpDirForFile } from "./lib/tmp-fixture.ts";
import { ACTIVITY_WINDOW_MS, formatAppliedReport, pruneWorktrees, ticketHoldFrom } from "./prune-worktrees.ts";
import { isLive, SETTLED, type Entry } from "./ticket-mode/queue/queue-entries-and-outcomes.ts";
import { ticketWorktreeHold } from "./ticket-mode/worktree-ready/worktree-hold.ts";
import { REMOVAL_LOG_ENV } from "./worktree/worktree-removal.ts";

const BASE = realpathSync(tmpDirForFile("prune-ticket-hold-"));
process.env[REMOVAL_LOG_ENV] = join(BASE, "worktree-removals");

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: sandboxGitEnv(), encoding: "utf8" });
const commit = (cwd: string, message: string) => git(cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", message);
const NOBODY_CLAIMS = () => ({ refused: false as const });
const IDLE = () => Date.now() + ACTIVITY_WINDOW_MS + 60_000;

/** A tree merged and clean, and one whose committed work is not on main, which only the #4620 by-ref rule removes. */
type Shape = "merged" | "ahead";
type QueueEntry = { key: string, phase: Entry["phase"], trackerState?: string };

const UNSETTLED: QueueEntry = { key: "HEY-1", phase: "finished", trackerState: "started" };
const COMPLETED: QueueEntry = { key: "HEY-1", phase: "finished", trackerState: "completed" };

let counter = 0;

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

test("the command turns the hold on: its listing keeps an unsettled ticket's idle tree", () => {
  const made = ticketTree("merged");
  writeQueue(join(made.scratch, "state", "tickets"), [{ key: "HEY-1", phase: "queued" }]);
  idle(made.tree);
  const out = execFileSync(process.execPath, [new URL("./prune-worktrees.ts", import.meta.url).pathname, made.primary],
    { cwd: made.primary, env: { ...sandboxGitEnv(), ATOMAUT_HOST: hostFileFor(made) }, encoding: "utf8" });
  assert.match(out, /is kept: ticket HEY-1 is on the board's queue/);
});

test("ticket settings that cannot be read turn the hold off, and say so in one line", async () => {
  const { hold, notice } = await ticketHoldFrom({ ATOMAUT_HOST: join(BASE, "no-such-host.json") });
  assert.equal(hold(join(BASE, "anything")), null);
  assert.match(notice ?? "", /^ticket worktrees: not held \(ticket settings unreadable: .*no-such-host\.json/);
  assert.ok(!(notice ?? "").includes("\n"));
});

/** The unsettled ticket's tree of `shape` is held and left on disk by the prune that `options` describe. */
function assertHeld(shape: Shape, options: { dryRun: boolean }) {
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
function pruneWithQueue(made: ReturnType<typeof ticketTree>, entries: QueueEntry[], options: { dryRun: boolean }) {
  const queuePath = writeQueue(made.scratch, entries);
  const ticketHold = ticketWorktreeHold({ worktreeRoot: made.root, queuePath, settled: SETTLED, isLive });
  return pruneWorktrees(made.primary, { now: IDLE(), claim: NOBODY_CLAIMS, removeByRef: true, ticketHold, ...options });
}

/** A queue file of `entries` in `dir`, and its path. */
function writeQueue(dir: string, entries: QueueEntry[]) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "queue.json");
  writeFileSync(path, JSON.stringify({ entries: entries.map(({ key, ...rest }) => ({ ticket: { key }, ...rest })) }));
  return path;
}

/** Age `tree`'s private gitdir past the activity window, for a run of the command, which takes no clock. */
function idle(tree: string) {
  const gitDir = git(tree, "rev-parse", "--absolute-git-dir").trim();
  const old = new Date(Date.now() - ACTIVITY_WINDOW_MS - 60_000);
  for (const file of ["index", "HEAD", "logs/HEAD"]) utimesSync(join(gitDir, file), old, old);
}

/** The runner's fixture host, with a case's state directory under `scratch`, its `primary` clone and its worktree `root` laid over it, so the CLI reads that case's queue. */
function hostFileFor({ scratch, primary, root }: ReturnType<typeof ticketTree>) {
  const fixture = JSON.parse(readFileSync(process.env.ATOMAUT_HOST as string, "utf8"));
  const host = join(scratch, "host.json");
  writeFileSync(host, JSON.stringify({ ...fixture, stateDir: join(scratch, "state"), clones: { "repo-a": primary }, tickets: { worktreeRoot: root } }));
  return host;
}

/** A primary checkout with `origin/main`, and one ticket's tree of `shape` under a worktree root. */
function ticketTree(shape: Shape) {
  counter += 1;
  const scratch = join(BASE, `case-${counter}`);
  const primary = join(scratch, "primary");
  mkdirSync(primary, { recursive: true });
  git(primary, "init", "--quiet", "-b", "main");
  commit(primary, "base");
  git(primary, "update-ref", "refs/remotes/origin/main", "HEAD");
  const root = join(scratch, "worktrees");
  const tree = join(root, "HEY-1", "repo-a");
  git(primary, "worktree", "add", "--quiet", "-b", "ticket-branch", tree, "main");
  if (shape === "ahead") commit(tree, "unpushed work");
  return { scratch, primary, root, tree };
}
