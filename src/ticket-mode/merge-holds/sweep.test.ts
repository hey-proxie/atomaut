/**
 * HEY-305: #2603 AND THE `decisions` ROUND QUEUED FOR IT AT 23:27:39. The board holds the pull request out of the merge queue from the next pass until the round has answered. What the hold does on GitHub (label, auto-merge off, dequeue) is the plugin's
 * `plugins/github/merge-flow/merge-queue.test.ts`.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { answerQueue } from "../pool-merge-queue/pool-merge-queue.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Hold } from "./decide.types.ts";
import { holdEndOf } from "./ends.ts";
import { boardHoldOn, mergeHoldsPath, readHolds, writeHolds } from "./store.ts";
import { sweepMergeHolds } from "./sweep.ts";

const REPO = "hey-proxie/atomaut";
const URL = `https://github.com/${REPO}/pull/2603`;
const PR = { repo: "atomaut", url: URL };

const round = (over: Partial<Entry> = {}): Entry => ({ ticket: { key: "HEY-299" }, phase: "queued", review: [PR], decisionsRound: true, ...over }) as unknown as Entry;
const finished = (kind: string, over: Partial<Entry> = {}): Entry => round({ phase: "finished", outcome: { kind, prs: [PR], reason: "r" } as Entry["outcome"], ...over });

/** A queued round over a host that reads states with `readPullState` still holds its pull request. */
async function assertHeldUnread(readPullState: ReturnType<typeof createFakeCodeHost>["readPullState"]): Promise<void> {
  const board = world();
  board.host.readPullState = readPullState;
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
}

function world(entry: Entry | null = round()) {
  const host = createFakeCodeHost();
  host.seedPull(REPO, 2603);
  let queue = { entries: entry === null ? [] : [entry] } as unknown as Queue;
  const stateDirectory = temporaryDirectory("merge-holds-");
  let now = 5;
  const context = { codeHost: host, store: { get: () => queue }, settings: { stateDir: stateDirectory }, ownLogin: { value: null }, now: () => now } as unknown as PoolContext;
  return { host, ctx: context, setClock: (time: number) => { now = time; }, stateDir: stateDirectory, set: (next: Entry | null) => { queue = { entries: next === null ? [] : [next] } as unknown as Queue; }, pass: async () => { await sweepMergeHolds(context); return host.queues.holds.splice(0); } };
}

test("HEY-305: a queued round holds its pull request, keeps it held while it runs, and releases it when it ends", async () => {
  const board = world();
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
  assert.deepEqual(readHolds(board.stateDir), { [URL]: { key: "HEY-299", since: 5 } });
  assert.equal(sweepMergeHolds(board.ctx), null, "a steady board makes no calls");
  for (const phase of ["starting", "running"] as const) {
    board.set(round({ phase }));
    assert.deepEqual(await board.pass(), [], phase);
  }
  board.set(finished("reviewed"));
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
  assert.deepEqual(readHolds(board.stateDir), {});
});

test("HEY-305: a round that crashed, was stopped or came back to a person keeps the hold, until a later round ends", async () => {
  const board = world();
  await board.pass();
  for (const kind of ["crashed", "stopped", "needs-human", "no-outcome"]) {
    board.set(finished(kind));
    assert.deepEqual(await board.pass(), [], kind);
  }
  board.set(round({ talk: true, phase: "running" }));
  assert.deepEqual(await board.pass(), [], "a talk session over it changes nothing");
  board.set(finished("ready-pr"));
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
});

test("HEY-305: the hold lifts when the ticket leaves the queue, and a merged pull request's is forgotten with no call", async () => {
  const gone = world();
  await gone.pass();
  gone.set(null);
  assert.deepEqual(await gone.pass(), [{ url: URL, on: false }]);
  const merged = world();
  await merged.pass();
  merged.set(round({ pullStates: { [URL]: "merged" } }));
  assert.deepEqual(await merged.pass(), []);
  assert.deepEqual(readHolds(merged.stateDir), {});
});

test("HEY-305: nothing is held for a talk session or a run with no round", async () => {
  assert.deepEqual(await world(round({ talk: true })).pass(), []);
  assert.deepEqual(await world(finished("ready-pr")).pass(), []);
});

test("HEY-305: a refused hold is asked again on the next pass", async () => {
  const board = world();
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  assert.deepEqual(readHolds(board.stateDir), { [URL]: { key: "HEY-299", since: 5, refused: true, why: "HTTP 403" } });
  board.host.queues.holdRefusal = null;
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
  assert.deepEqual(readHolds(board.stateDir), { [URL]: { key: "HEY-299", since: 5 } });
});

test("HEY-305: a hold GitHub did not fully take is still lifted when the round ends, as its label may be on", async () => {
  const board = world();
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  board.host.queues.holdRefusal = null;
  board.set(finished("reviewed"));
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
});

test("HEY-305: the label of three queue removals is the queue record's: a round's end does not lift it, and a push during a round does not either", async () => {
  const held = { head: "h", step: "held", removals: 3, held: true, note: "removed" } as const;
  const board = world(round({ queueHeads: { [URL]: held } }));
  await board.pass();
  const pushed = { url: URL, read: { state: "open", head: "i", queue: { queued: false, removals: [] } } } as unknown as Parameters<typeof answerQueue>[2][number];
  const answer = await answerQueue(board.ctx, finished("crashed", { queueHeads: { [URL]: held } }), [pushed]);
  assert.deepEqual([board.host.queues.holds, answer.heads], [[], {}], "the queue record lets go, and the label stays for the round");
  board.set(finished("reviewed", { queueHeads: { [URL]: held } }));
  assert.deepEqual(await board.pass(), [], "the round's end leaves the label to the queue record");
  assert.deepEqual(readHolds(board.stateDir), {});
});

test("HEY-305: a record that cannot be read places and lifts nothing, and holds what it may hold", async () => {
  const board = world();
  writeHolds(board.stateDir, {});
  writeFileSync(mergeHoldsPath(board.stateDir), "not json");
  assert.deepEqual(await board.pass(), []);
  assert.deepEqual(boardHoldOn(board.stateDir, URL), { unreadable: "the record of held pull requests cannot be read" });
});

test("HEY-305: the pool's pass holds the pull request of a queued round", async () => {
  const fixture = poolFixture({ keys: ["NBF-1"], max: 0 });
  const host = createFakeCodeHost();
  host.seedPull(REPO, 2603);
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], review: [PR] }] });
  await fixture.restart({ codeHost: host }).tick();
  assert.deepEqual(host.queues.holds, [{ url: URL, on: true }]);
});

test("HEY-305: a push lifts the label of a three-removals hold GitHub did not fully take, and an unreadable record makes the release ask again", async () => {
  const notTaken = { head: "h", step: "held", removals: 3, held: false, note: "removed" } as const;
  const pushed = { url: URL, read: { state: "open", head: "i", queue: { queued: false, removals: [] } } } as unknown as Parameters<typeof answerQueue>[2][number];
  const board = world(null);
  await answerQueue(board.ctx, finished("crashed", { queueHeads: { [URL]: notTaken } }), [pushed]);
  assert.deepEqual(board.host.queues.holds.splice(0), [{ url: URL, on: false }]);
  writeHolds(board.stateDir, {});
  writeFileSync(mergeHoldsPath(board.stateDir), "not json");
  const answer = await answerQueue(board.ctx, finished("crashed", { queueHeads: { [URL]: notTaken } }), [pushed]);
  assert.deepEqual([board.host.queues.holds, answer.heads[URL]?.step], [[], "held"]);
});

test("HEY-365: a pull request the code host says has merged is never held, though the round has no record of its state", async () => {
  const merged = `https://github.com/${REPO}/pull/17`;
  const board = world(round({ review: [PR, { repo: "atomaut", url: merged }] }));
  board.host.seedPull(REPO, 17, { state: "merged" });
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }], "only the open one");
  assert.deepEqual(Object.keys(readHolds(board.stateDir)), [URL]);
  assert.equal(sweepMergeHolds(board.ctx), null, "the merge is remembered, so the next pass makes no calls");
});

test("HEY-365: a refused hold on a pull request that has merged since is dropped from the record", async () => {
  const board = world();
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  board.host.queues.holdRefusal = null;
  board.host.seedPull(REPO, 2603, { state: "merged" });
  assert.deepEqual(await board.pass(), []);
  assert.deepEqual(readHolds(board.stateDir), {});
});

test("HEY-365: a pull request whose state cannot be read is held", async () => {
  await assertHeldUnread(async () => null);
  await assertHeldUnread(async () => { throw new Error("HTTP 502"); });
});

test("HEY-368: a round's hold on a pull request that closed is lifted once the round answers, so one reopened keeps no label", async () => {
  const board = world();
  await board.pass();
  board.set(finished("reviewed", { pullStates: { [URL]: "closed" } }));
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
  assert.deepEqual(readHolds(board.stateDir), {});
});

test("HEY-585: a lift records when the hold ended, and a refused one records none", async () => {
  const board = world();
  await board.pass();
  board.set(finished("reviewed"));
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  assert.equal(await holdEndOf(board.stateDir, URL), undefined);
  board.host.queues.holdRefusal = null;
  await board.pass();
  assert.equal(await holdEndOf(board.stateDir, URL), 5);
});

const SIBLING = `https://github.com/${REPO}/pull/17`;
const BOTH = [PR, { repo: "atomaut", url: SIBLING }];

test("HEY-694: a round holds the pull requests it is for, not those it spares", async () => {
  const board = scoped({ roundScope: { spares: { [SIBLING]: "h" }, unapproved: {} } });
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
  assert.deepEqual(await scoped({}).pass(), [{ url: URL, on: true }, { url: SIBLING, on: true }], "a round with no record holds all");
});

/** A round that spares a pull request held for `reason` leaves that hold and its record. */
async function assertSparedKeeps(reason: Partial<Hold>): Promise<void> {
  const held = scoped({ roundScope: { spares: { [SIBLING]: "h" }, unapproved: {} } });
  writeHolds(held.stateDir, { [SIBLING]: { key: "HEY-299", since: 1, ...reason } });
  assert.deepEqual(await held.pass(), [{ url: URL, on: true }], Object.keys(reason)[0]);
  assert.ok(readHolds(held.stateDir)[SIBLING], "the record stays");
}

/** A board whose round, queued at 1 000 and changed by `over`, has both pull requests open. */
function scoped(over: Partial<Entry>) {
  const board = world(round({ review: BOTH, queuedAt: 1000, ...over }));
  board.host.seedPull(REPO, 17);
  return board;
}

test("HEY-694: a hold left on a pull request the round spares is lifted, and one a person or a review has stays", async () => {
  const board = scoped({});
  await board.pass();
  board.set(round({ review: BOTH, roundScope: { spares: { [SIBLING]: "h" }, unapproved: {} } }));
  assert.deepEqual(await board.pass(), [{ url: SIBLING, on: false }]);
  await assertSparedKeeps({ byHand: { who: null, at: "now" } });
  await assertSparedKeeps({ review: { head: "h", by: "a" } });
});

test("HEY-694: a pull request known not to be approved is held once the round has lasted 3 minutes, and not before", async () => {
  const board = scoped({ roundScope: { spares: {}, unapproved: { [URL]: "h" } } });
  board.setClock(180_999);
  assert.deepEqual(await board.pass(), [{ url: SIBLING, on: true }]);
  assert.equal(sweepMergeHolds(board.ctx), null, "waiting makes no call");
  board.setClock(181_000);
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
});

test("HEY-694: a review's reason is not delayed", async () => {
  const board = scoped({ roundScope: { spares: {}, unapproved: { [URL]: "h" } } });
  writeHolds(board.stateDir, { [URL]: { key: "HEY-299", since: 1, refused: true, forPerson: true, review: { head: "h", by: "a" } } });
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }, { url: SIBLING, on: true }]);
});

test("HEY-694: a young round that ends with no answer is owed the hold it had not placed, and it is kept", async () => {
  const roundScope = { spares: {}, unapproved: { [URL]: "h" } };
  const board = scoped({ review: [PR], roundScope });
  assert.deepEqual(await board.pass(), []);
  board.set(finished("crashed", { roundScope }));
  board.host.queues.holdRefusal = "HTTP 403";
  await board.pass();
  board.host.queues.holdRefusal = null;
  assert.deepEqual(await board.pass(), [{ url: URL, on: true }]);
  assert.equal(sweepMergeHolds(board.ctx), null);
  board.set(finished("reviewed", { roundScope }));
  assert.deepEqual(await board.pass(), [{ url: URL, on: false }]);
  const answered = scoped({ review: [PR], roundScope });
  answered.set(finished("ready-pr", { roundScope }));
  assert.deepEqual(await answered.pass(), []);
});
