// @ts-check
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { closeCheck } from "../after-merge/checks.ts";
import { seedChecks } from "../after-merge/checks/seeding.ts";
import { afterMergeChecksPath, changeChecks } from "../after-merge/store.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { syncTrackerUpkeep } from "../tracker-upkeep/sweep.ts";
import type { Closing, CompletingSource, FailingOn, HeldQueue, StaysOpenCase } from "./sweep.types.ts";

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const PULL = "https://github.com/a11ign/agent-org/pull/1";
const FINISHED = { kind: "checked", reason: "Shipped under another ticket.", finished: true } as const;

/** A finished run of `key`, `at` ms before now, with `over` set on it; its outcome is `FINISHED` unless `over` says otherwise. */
const runOf = (key: string, over: Partial<Entry> = {}): Entry =>
  ({ ticket: { key, title: key }, phase: "finished", repos: [], outcome: FINISHED, queuedAt: NOW - 10, finishedAt: NOW - 5, ...over }) as unknown as Entry;

/** A finished checked run of `key` that finished at `at`. */
const older = (key: string, at: number) => runOf(key, { outcome: { kind: "checked", reason: `reason of ${key}` }, finishedAt: at });

/** The state type of each of `keys` as `tracker` says it. */
const statesOf = async (tracker: ReturnType<typeof createFakeTracker>, ...keys: string[]) => {
  const states = await tracker.stateTypes(keys);
  return states.values().toArray();
};

test("HEY-273: a checked and finished run's ticket is completed once, with the reason as the comment, and no item is listed", async () => {
  const { tracker, source, completed } = trackerOf("A-1");
  const board = boardOver(source, [runOf("A-1")]);
  await board.sweep();
  await board.sweep();
  assert.deepEqual(completed, [["A-1", "Shipped under another ticket."]]);
  assert.deepEqual(await statesOf(tracker, "A-1"), ["completed"]);
  assert.equal(board.held.queue.entries[0]?.closedByBoard, true);
  assert.deepEqual(board.items(), []);
});

test("HEY-273: a completion the tracker refuses is said and tried again at the next refresh, and does not stop another ticket's", async () => {
  const { tracker, source } = trackerOf("A-1", "A-2");
  const refusing = { on: true };
  const board = boardOver({ ...source, complete: (key, comment) => (key === "A-1" && refusing.on ? Promise.reject(new Error("fetch failed")) : source.complete(key, comment)) }, [runOf("A-1"), runOf("A-2")]);
  await board.sweep();
  assert.deepEqual(await statesOf(tracker, "A-1", "A-2"), ["unstarted", "completed"]);
  assert.ok(board.said.includes("A-1: the board could not close it, and tries again at the next refresh: fetch failed"), board.said.join("\n"));
  assert.deepEqual(board.items().map(({ key }) => key), ["A-1"], "the ticket it left open is listed");
  refusing.on = false;
  await board.sweep();
  assert.deepEqual(await statesOf(tracker, "A-1"), ["completed"]);
  assert.deepEqual(board.items(), []);
});

/** The sweep twice over one `run` of A-1 on `source`, under the board's `settings`: the ticket stays open with exactly one item, whose words match `left`. */
async function assertStaysOpen(source: TicketSource, run: Entry, { left, settings }: StaysOpenCase) {
  const board = boardOver(source, [run], settings);
  await board.sweep();
  await board.sweep();
  assert.equal(board.held.queue.entries[0]?.closedByBoard, undefined, "not closed");
  const items = board.items();
  assert.equal(items.length, 1);
  assert.deepEqual([items[0]?.kind, items[0]?.key, items[0]?.target, items[0]?.since], ["needs-you", "A-1", "checked-run:A-1", NOW - 5]);
  assert.match(items[0].reason, left);
  return board;
}

/** A board over `source` whose queue holds `entries`, with its state in a fresh directory; every line said is kept. `settings` are the board's beside its state directory. */
function boardOver(source: TicketSource, entries: readonly Entry[], settings: Readonly<Record<string, unknown>> = {}) {
  const stateDirectory = temporaryDirectory("checked-runs-");
  const held: HeldQueue = { queue: { ...emptyQueue(3), entries: [...entries] } };
  const said: string[] = [];
  const all = { stateDir: stateDirectory, plan: null, planner: null, ...settings };
  const context = { source, settings: all, now: () => NOW, store: { get: () => held.queue, set: (queue: Queue) => { held.queue = queue; } } } as unknown as PoolContext;
  const items = () => loadSignals(stateDirectory).filter(({ target }) => target?.startsWith("checked-run:"));
  return { ctx: context, held, said, items, sweep: () => syncTrackerUpkeep(context, (line) => { said.push(line); }) };
}

test("HEY-273: a finished run with a later plan step left does not close its ticket", async () => {
  const { source, completed } = trackerOf("A-1");
  await assertStaysOpen(source, runOf("A-1", { outcome: FINISHED, planSteps: 3 }), { left: /Left: the plan steps after step 1 of 3\. Who acts: the managing session/ });
  assert.deepEqual(completed, []);
});

/**
 * Give `key`'s ticket on the board `ctx` a plan file of two steps.
 * @param context the pool whose queue, settings and code host are used
 */
function writeTwoStepPlan(context: PoolContext, key: string): void {
  const directory = join(ticketDirectory(context.settings, key), "paths");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "plan.md"), "## Step 1: one\n\ntext\n\n## Step 2: two\n\ntext\n");
}

test("HEY-273: the plan file's steps count too, and a run on the last step closes its ticket", async () => {
  const { tracker, source } = trackerOf("A-1", "A-2");
  const settings = { plan: String.raw`plan\.md$` };
  const board = boardOver(source, [runOf("A-1"), runOf("A-2", { outcome: FINISHED, steps: [{ step: 1, of: 2, prs: [] }] })], settings);
  for (const key of ["A-1", "A-2"]) writeTwoStepPlan(board.ctx, key);
  await board.sweep();
  assert.deepEqual(await statesOf(tracker, "A-1", "A-2"), ["unstarted", "completed"]);
  assert.match(board.items()[0].reason, /the plan steps after step 1 of 2/);
});

test("HEY-587: a run that recorded more steps than its current plan numbers closes its ticket, and one with no plan goes by what it recorded", async () => {
  const { tracker, source } = trackerOf("A-1", "A-2");
  const recorded = [1, 2, 3].map((n) => ({ n, title: `old ${n}` }));
  const run = (key: string) => runOf(key, { outcome: FINISHED, steps: [{ step: 1, of: 2, prs: [] }], plannedSteps: recorded });
  const board = boardOver(source, [run("A-1"), run("A-2")], { plan: String.raw`plan\.md$` });
  writeTwoStepPlan(board.ctx, "A-1");
  await board.sweep();
  assert.deepEqual(await statesOf(tracker, "A-1", "A-2"), ["completed", "unstarted"]);
});

test("HEY-273: a finished run whose pull request was declared partial does not close its ticket", async () => {
  const { source } = trackerOf("A-1");
  await assertStaysOpen(source, runOf("A-1", { outcome: FINISHED, partial: "the docs remain" }), { left: /declared it partial: the docs remain/ });
});

test("HEY-273: a finished run with an open pull request does not close its ticket, and the next sweep after it merges does", async () => {
  const { tracker, source, completed } = trackerOf("A-1");
  tracker.linkPull("A-1", PULL, "open");
  const board = await assertStaysOpen(source, runOf("A-1"), { left: /open pull requests: .*pull\/1/ });
  tracker.linkPull("A-1", PULL, "merged");
  await board.sweep();
  assert.equal(completed.length, 1);
  assert.deepEqual(board.items(), []);
});

test("HEY-273: a pull request the run recorded and the tracker does not link counts as open until it is read as merged or closed", async () => {
  const { source } = trackerOf("A-1");
  await assertStaysOpen(source, runOf("A-1", { outcome: FINISHED, opened: [{ repo: "a11ign/agent-org", url: PULL }] }), { left: /open pull requests/ });
});

test("HEY-273: a finished run with an open sub-issue does not close its ticket", async () => {
  const { tracker, source } = trackerOf();
  tracker.seed(fakeTicket("A-1", { children: ["A-2"] }));
  await assertStaysOpen(source, runOf("A-1"), { left: /open sub-issues: A-2/ });
});

test("HEY-273: pull request states that cannot be read, or that the tracker does not have, leave the ticket open", async () => {
  const failing = trackerOf("A-1");
  await assertStaysOpen({ ...failing.source, pullStates: () => Promise.reject(new Error("fetch failed")) }, runOf("A-1"), { left: /could not be read \(fetch failed\)/ });
  const without = trackerOf("A-1");
  await assertStaysOpen({ ...without.source, pullStates: undefined }, runOf("A-1"), { left: /could not be read \(the tracker cannot say\)/ });
  assert.deepEqual([...failing.completed, ...without.completed], []);
});

test("HEY-273: a review run and a planning run close no ticket, and neither does a tracker that cannot complete one", async () => {
  await assertStaysOpen(trackerOf("A-1").source, runOf("A-1", { outcome: FINISHED, review: [] }), { left: /planning or review run/ });
  await assertStaysOpen(trackerOf("A-1").source, runOf("A-1", { outcome: FINISHED, plan: { model: "m", effort: "high" } }), { left: /planning or review run/, settings: { planner: {} } });
  await assertStaysOpen({ ...trackerOf("A-1").source, complete: undefined }, runOf("A-1"), { left: /cannot complete a ticket/ });
});

test("HEY-273: a run that says its ticket is not finished lists what is left and who acts, and closes nothing", async () => {
  const { source, completed } = trackerOf("A-1");
  const board = await assertStaysOpen(source, runOf("A-1", { outcome: { kind: "checked", reason: "r", finished: false, left: "a reading of the board", who: "the Owner" } }), { left: /Left: a reading of the board\. Who acts: the Owner/ });
  assert.match(board.items()[0].act, /dismiss\(key: "A-1", confirm: true\).*then queue\(keys: \["A-1"\]\).*set_state\(key: "A-1", state: "Done", reason: "<why it is finished>", confirm: true\)/);
  assert.deepEqual(completed, []);
});

test("HEY-273: a ticket a person closes between the reads and the close is left alone", async () => {
  const { tracker, source, completed } = trackerOf("A-1");
  const board = boardOver({ ...source, read: (key) => {
    tracker.closeAt(key, "canceled", NOW);
    return source.read(key);
  } }, [runOf("A-1")]);
  await board.sweep();
  assert.deepEqual(completed, []);
});

test("HEY-273: a tracker that cannot be asked keeps the last items and says why", async () => {
  const { tracker, source } = trackerOf("A-1", "A-2");
  tracker.linkPull("A-1", PULL, "open");
  const failing: FailingOn = { on: "nothing" };
  const board = boardOver({ ...source,
    read: (key) => (failing.on === "read" ? Promise.reject(new Error("fetch failed")) : source.read(key)),
    stateTypes: (keys) => (failing.on === "stateTypes" ? Promise.reject(new Error("fetch failed")) : source.stateTypes(keys)) }, [runOf("A-1")]);
  await board.sweep();
  const before = board.items();
  assert.equal(before.length, 1);
  const assertKept = async (on: "read" | "stateTypes") => {
    failing.on = on;
    board.said.length = 0;
    await board.sweep();
    assert.deepEqual(board.items(), before, on);
    assert.match(board.said.join("\n"), /fetch failed/, on);
  };
  await assertKept("read");
  await assertKept("stateTypes");
});

test("HEY-273: runs that did not say are listed in one item, oldest first, with their reasons; nothing is closed, and a closed one leaves the list", async () => {
  const { tracker, source, completed } = trackerOf("A-1", "A-2", "A-3", "A-4");
  tracker.closeAt("A-4", "completed", NOW);
  const board = boardOver(source, [older("A-2", 2), older("A-1", 1), older("A-3", 3), older("A-4", 4)]);
  await board.sweep();
  const items = board.items();
  assert.equal(items.length, 1);
  assert.deepEqual([items[0]?.kind, items[0]?.key, items[0]?.since], ["needs-you", null, 1]);
  assert.match(items[0].reason, /\(3\): A-1: reason of A-1 \| A-2: reason of A-2 \| A-3: reason of A-3$/);
  assert.deepEqual(completed, []);
  tracker.closeAt("A-1", "completed", NOW);
  await board.sweep();
  assert.match(board.items()[0].reason, /\(2\): A-2: .*A-3: /);
  tracker.closeAt("A-2", "completed", NOW);
  tracker.closeAt("A-3", "completed", NOW);
  await board.sweep();
  assert.deepEqual(board.items(), []);
});

test("HEY-273: the items are kept beside the tracker-full signal, and each write keeps the other's", async () => {
  const { tracker, source } = trackerOf("A-1", "A-2");
  tracker.setLimit(2);
  const board = boardOver(source, [runOf("A-1", { outcome: { kind: "checked", reason: "r" } })]);
  await board.sweep();
  await board.sweep();
  assert.deepEqual(loadSignals(board.ctx.settings.stateDir).map(({ kind }) => kind), ["tracker-full", "needs-you"]);
});

test("HEY-273: a ticket the tracker says it could not complete is listed with its words, and is not recorded as closed", async () => {
  const { source } = trackerOf("A-1");
  await assertStaysOpen({ ...source, complete: () => Promise.resolve("A-1's team has no completed state") }, runOf("A-1"), { left: /Left: A-1's team has no completed state/ });
});

test("HEY-273: a completion that moved the ticket and then failed still gets the reason as a comment", async () => {
  const { tracker, source } = trackerOf("A-1");
  const posted: string[] = [];
  const board = boardOver({ ...source,
    complete: async (key) => {
      tracker.closeAt(key, "completed", NOW);
      throw new Error("the comment failed");
    },
    comment: async (_key, body) => { posted.push(body); } }, [runOf("A-1")]);
  await board.sweep();
  assert.deepEqual(posted, ["Shipped under another ticket."]);
  assert.equal(board.held.queue.entries[0]?.closedByBoard, true);
  assert.deepEqual(board.items(), []);
});

test("HEY-273: a ticket whose description changed after the run read it is not closed", async () => {
  const { source } = trackerOf("A-1");
  await assertStaysOpen(source, runOf("A-1", { outcome: FINISHED, briefedAgainst: ticketReadOf({ description: "what the run was briefed with", updatedAt: undefined }, 1) }), { left: /description changed after the run read it/ });
});

test("HEY-273: steps the run recorded at its start count, and so does the open pull request of the step it is stacked on", async () => {
  await assertStaysOpen(trackerOf("A-1").source, runOf("A-1", { outcome: FINISHED, plannedSteps: [{ n: 1, title: "" }, { n: 2, title: "" }] }), { left: /step 1 of 2/ });
  const stepBase = { step: 1, repo: "a11ign/agent-org", url: PULL, branch: "b", head: "h" } as unknown as Entry["stepBase"];
  await assertStaysOpen(trackerOf("A-1").source, runOf("A-1", { outcome: FINISHED, stepBase }), { left: /open pull requests: .*pull\/1/ });
});

test("HEY-406: an entry the board wrote for the record is no change of the ticket, so a finished run still closes it", async () => {
  const description = "Fix it.\n";
  const recorded = `${description}\n## Decisions (the chairman, 2026-12-22)\n\n* **Decision:** Set it.\n`;
  const { tracker, source, completed } = trackerOf();
  tracker.seed(fakeTicket("A-1", { description: recorded }));
  const board = boardOver(source, [runOf("A-1", { outcome: FINISHED, briefedAgainst: ticketReadOf({ description }, NOW), boardRecords: ["Set it."] })]);
  await board.sweep();
  assert.equal(completed.length, 1);
});

const UNSAID = { kind: "checked", reason: "Only the check is left.", finished: false, left: "the After-merge line", who: "the board" } as const;
const LISTED = [{ line: "the board's read.", owner: null }];

/** A finished run of `A-1` that said only its After-merge lines are left; `over` is set over the run. */
const leftRun = (over: Partial<Entry> = {}): Entry => runOf("A-1", { outcome: { ...UNSAID, onlyAfterMerge: true }, ...over });

/**
 * A board holding a run that left only its After-merge line, listed as one check, which `by` closed with `result`; open when no `result` is given.
 * @param tracker the fake tracker of `A-1`
 * @param closing how the check closed, and who closed it
 * @param closing.result how it closed; none leaves it open
 * @param closing.by who closed it
 */
const boardWithCheck = (tracker: ReturnType<typeof trackerOf>, { result, by = "agent" }: Closing = {}) => {
  const run = leftRun({ afterMerge: LISTED });
  const board = boardOver(tracker.source, [run]);
  const seeded = seedChecks({ checks: {} }, [run], { now: NOW });
  const closed = result === undefined ? null : closeCheck(seeded, "A-1#1", { request: { result, evidence: "what was seen", by }, now: NOW });
  changeChecks(afterMergeChecksPath(board.ctx.settings.stateDir), () => (closed?.ok ? closed.file : seeded));
  return { ...board, completed: tracker.completed };
};

test("HEY-385: the ticket of a run that left only its After-merge lines is completed once its check passed, or a person superseded it", async () => {
  const boards = [boardWithCheck(trackerOf("A-1"), { result: "passed" }), boardWithCheck(trackerOf("A-1"), { result: "superseded", by: "person" })];
  await Promise.all(boards.map((board) => board.sweep()));
  assert.deepEqual(boards.map((board) => board.completed), [[["A-1", "Only the check is left."]], [["A-1", "Only the check is left."]]]);
  assert.deepEqual(boards.map((board) => board.items()), [[], []]);
});

test("HEY-385: a check that is only listed keeps the ticket open, with no item", async () => {
  const board = boardWithCheck(trackerOf("A-1"));
  await board.sweep();
  assert.deepEqual([board.completed, board.items()], [[], []]);
});

test("HEY-385: a failed check, or one an agent superseded, keeps the ticket open and says which", async () => {
  const closings = [{ result: "failed" }, { result: "failed", by: "person" }, { result: "superseded" }] satisfies Closing[];
  const boards = closings.map((closing) => boardWithCheck(trackerOf("A-1"), closing));
  await Promise.all(boards.map((board) => board.sweep()));
  assert.deepEqual(boards.flatMap((board) => board.completed), []);
  const reasons = boards.map((board) => board.items()[0]?.reason ?? "");
  assert.match(reasons[0], /After-merge check A-1#1 is failed: what was seen\. Who acts: the managing session/);
  assert.match(reasons[1], /After-merge check A-1#1 is failed/);
  assert.match(reasons[2], /After-merge check A-1#1 is superseded/);
});

test("HEY-385: a listed line with no check record yet keeps the ticket open quietly", async () => {
  const { source, completed } = trackerOf("A-1");
  const board = boardOver(source, [leftRun({ afterMerge: LISTED })]);
  await board.sweep();
  assert.deepEqual([completed, board.items()], [[], []]);
  assert.doesNotMatch(board.said.join("\n"), /could not read/);
});

test("HEY-385: checks that cannot be read keep the ticket open and are said", async () => {
  const board = boardWithCheck(trackerOf("A-1"), { result: "passed" });
  writeFileSync(afterMergeChecksPath(board.ctx.settings.stateDir), "not json");
  await board.sweep();
  assert.deepEqual(board.completed, []);
  assert.match(board.said.join("\n"), /A-1: the board could not read/);
});

test("HEY-385: a ticket whose checks are not listed yet, or whose run did not say only they are left, stays open", async () => {
  const unlisted = trackerOf("A-1");
  await assertStaysOpen(unlisted.source, leftRun(), { left: /Left: the After-merge line/ });
  const unsaid = trackerOf("A-1");
  await assertStaysOpen(unsaid.source, leftRun({ outcome: UNSAID, afterMerge: LISTED }), { left: /Left: the After-merge line/ });
  assert.deepEqual([...unlisted.completed, ...unsaid.completed], []);
});

/** A fake tracker of the tickets `keys`, with the calls of `complete` recorded in `completed`. */
function trackerOf(...keys: string[]) {
  const tracker = createFakeTracker(keys.map((key) => fakeTicket(key)));
  const completed: [string, string][] = [];
  const source: CompletingSource = { ...tracker, complete: (key, comment) => {
    completed.push([key, comment]);
    return tracker.complete(key, comment);
  } };
  return { tracker, source, completed };
}

test("HEY-555: a checked run whose reason comment is refused as archived is closed as it would have been", async () => {
  const { tracker, source } = trackerOf("A-1");
  const board = boardOver({ ...source,
    complete: async (key) => {
      tracker.closeAt(key, "completed", NOW);
      throw new Error("the comment failed");
    },
    comment: async () => { throw Object.assign(new Error("Linear answered 200: issue archived"), { ticketArchived: true }); } }, [runOf("A-1")]);
  await board.sweep();
  assert.equal(board.held.queue.entries[0]?.closedByBoard, true);
  assert.deepEqual(board.items(), []);
});
