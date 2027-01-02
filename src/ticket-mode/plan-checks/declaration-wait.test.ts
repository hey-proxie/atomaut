/**
 * A run that has just merged waits, off the Needs-you lane, while the board reads what its pull request declared (HEY-408). The tests use the in-memory tracker, code host and clock, and judge the queue as the board serves it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { countsOf } from "../../mcp/attention/lanes.ts";
import type { CheckInReads } from "../../mcp/check-in/check-in-reads.types.ts";
import { checkInOf } from "../../mcp/check-in/check-in-record.ts";
import { checkInText } from "../../mcp/check-in/check-in-text.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { runStatus } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "../board-view/run-reason.ts";
import { walkWaits } from "../dead-blockers/detect.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { releasingAfter } from "../pool-settle/pool-settled-fixture.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { ticketWaitEnded, ticketWaits } from "../queue/rounds/queue-cap.ts";
import { logOf } from "../queue/run-log.ts";
import { queueView } from "../queue-view/queue-view.ts";
import type { WorldOptions } from "./declaration-wait.test.types.ts";

const PR = "https://github.com/a11ign/announcement-emulator/pull/2";
const STEP_ONE = "step 1 of 3: the board reads a body; steps 2 and 3 remain";
const READING = "reading what a11ign/announcement-emulator #2 declared (Closes or Partial:) before acting on its merge";
const HOUR = 60 * 60_000;
const MINUTE = 60_000;
/** When the board first records the merge in these tests, hours after the run finished. */
const MERGED_AT = 5 * HOUR;

/** NBF-1 finished on a ready pull request that has merged, over the in-memory tracker, code host and a clock the test moves. `finished` overrides the run's fields, and `body`, when given, is what the merged pull request says. */
function world({ finished = {}, body }: WorldOptions = {}) {
  const clock = { now: MERGED_AT };
  const tracker = createFakeTracker([fakeTicket("NBF-1", { status: "In Progress", statusType: "started" })]);
  const { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, comment, moveToWorkingState } = tracker;
  const source: TicketSource = { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, comment, moveToWorkingState };
  const codeHost = createFakeCodeHost();
  const made = poolFixture({ keys: ["NBF-1"], now: () => clock.now });
  const pool = made.restart({ source, codeHost });
  const [entry] = made.store.get().entries;
  const outcome: Outcome = { kind: "ready-pr", prs: [{ repo: "announcement-emulator", url: PR }], partial: STEP_ONE };
  made.store.set({ ...made.store.get(), entries: [{ ...entry, phase: "finished", outcome, finishedAt: 100, partial: STEP_ONE, ...finished }] });
  tracker.linkPull("NBF-1", PR, "merged");
  const seed = (text: string) => codeHost.seedPull("a11ign/announcement-emulator", 2, { state: "merged", findings: { title: "t", number: 2, body: text, sections: [] } });
  if (body !== undefined) seed(body);
  return { ...made, clock, tracker, source, codeHost, pool, seed };
}
type World = ReturnType<typeof world>;

const run = ({ store }: World): Entry => store.get().entries[0];
const needsYouEvents = ({ store }: World) => logOf(store.get(), "NBF-1").filter((event) => event.kind === "needs-you");

/** What the board serves of the queue of the world `made`, and what the lane, its count and `check_in` make of it at the world's time. */
function seen(made: World) {
  const view = queueView({ store: made.store, pool: {}, update: () => ({ version: null, note: null, next: null }), settings: made.settings, now: () => made.clock.now });
  const none = { value: null, failure: null };
  const reads = { queue: { value: view, failure: null }, asks: { value: { asks: [] }, failure: null }, health: none, signals: none, filings: none, host: none, changes: none, errors: none, budget: none, unqueued: none, retro: none, held: none } as unknown as CheckInReads;
  const items = attentionItems({ asks: [], queue: { ...view, held: view.held ?? undefined }, health: null }, made.clock.now);
  const [entry] = view.entries;
  return { status: runStatus(entry, view.entries), line: reasonOf(entry).line, items: items.filter((item) => item.lane === "needs-you"), count: countsOf(items)["needs-you"],
    checkIn: checkInText({ record: checkInOf(reads, 0, made.clock.now), reads, now: made.clock.now }) };
}

test("HEY-408: while the merged body is not read yet the run is Waiting: no lane item, no count, no needs-you in check_in or the log, and the card says what is read", async () => {
  const made = world();
  await made.pool.refreshTracker();
  const { status, line, items, count, checkIn } = seen(made);
  assert.deepEqual([status, line, items, count], ["waiting", READING, [], 0]);
  assert.match(checkIn, /^needs you: 0 /);
  assert.doesNotMatch(checkIn, /\[needs-you\]/);
  assert.deepEqual(needsYouEvents(made), []);
});

test("HEY-408: a run waiting for the read is no dead blocker, and starts no wait-ended round though the planner marked it as waiting on a ticket", async () => {
  const made = world({ finished: { waitingOnTicket: { key: "NBF-9", reason: "a red check", since: 100 } } });
  await made.pool.refreshTracker();
  assert.equal(seen(made).line, READING);
  const queue = made.store.get();
  assert.deepEqual(ticketWaits(queue), []);
  assert.equal(ticketWaitEnded(queue, "NBF-1", { why: "merged", now: made.clock.now }), queue);
  const [finished] = queue.entries;
  const dependent: Entry = { ...finished, ticket: { ...finished.ticket, key: "NBF-2" }, phase: "queued", outcome: undefined, partial: undefined, pullStates: undefined, waitingOnTicket: undefined,
    blockers: [{ key: "NBF-1", state: "started", status: "In Progress" }] as unknown as Entry["blockers"] };
  const walk = walkWaits({ queue: { ...queue, entries: [{ ...finished, waitingOnTicket: undefined }, dependent] }, facts: new Map(), label: null });
  assert.deepEqual(walk.roots, []);
});

/** The `codeHost` of a world, refusing to give a merged body. */
function refusingOf({ codeHost }: World) {
  return { ...codeHost, readMergedDescription: async () => { throw new Error("gh: diff too large (HTTP 406)\nand more"); } };
}

const REFUSED_SAID = "Off the escalation list: could not read what a11ign/announcement-emulator #2 declared (Closes or Partial:): gh: diff too large (HTTP 406)";

test("HEY-692: a refused read is Waiting for an hour, then in the lane with the code host's reason in the item and in check_in, and advises no new run", async () => {
  const made = world();
  const pool = made.restart({ source: made.source, codeHost: refusingOf(made) });
  await pool.refreshTracker();
  assert.deepEqual([seen(made).status, seen(made).count, needsYouEvents(made)], ["waiting", 0, []]);
  made.clock.now = MERGED_AT + HOUR - 1;
  await pool.refreshTracker();
  assert.deepEqual([seen(made).status, seen(made).count], ["waiting", 0]);
  made.clock.now = MERGED_AT + HOUR;
  await pool.refreshTracker();
  const { status, line, items, count, checkIn } = seen(made);
  assert.deepEqual([status, line, count, items[0].since], ["needs-you", REFUSED_SAID, 1, MERGED_AT]);
  assert.equal(items[0].reason, REFUSED_SAID);
  assert.equal(items[0].act, "no run is needed: the board reads it again at every refresh; mend what stops the read, or dismiss(key: \"NBF-1\", confirm: true) once nothing is left for the run");
  assert.ok(checkIn.includes(REFUSED_SAID), checkIn);
  assert.equal(needsYouEvents(made).length, 1);
});

test("HEY-692: a reason an earlier read was refused with is dropped when a later read is refused nothing", async () => {
  const made = world();
  const answersNothing = { ...made.codeHost, readMergedDescription: async () => null };
  await made.restart({ source: made.source, codeHost: refusingOf(made) }).refreshTracker();
  const pool = made.restart({ source: made.source, codeHost: answersNothing });
  await pool.refreshTracker();
  made.clock.now = MERGED_AT + HOUR;
  await pool.refreshTracker();
  assert.equal(seen(made).line, "Off the escalation list: could not read what a11ign/announcement-emulator #2 declared (Closes or Partial:): the code host has not given the merged body in 60 minutes");
});

test("HEY-692: the record of a pull request that is not the run's own starts no hour", async () => {
  const made = world({ finished: { pullStates: { [PR]: "merged" } } });
  const merged = { kind: "merged" as const, mergedAt: new Date(MERGED_AT).toISOString() };
  made.store.set({ ...made.store.get(), runLog: { "NBF-1": [{ ...merged, url: PR, at: MERGED_AT }, { ...merged, url: `${PR}0`, at: MERGED_AT + HOUR }] } });
  await made.pool.refreshTracker();
  made.clock.now = MERGED_AT + HOUR;
  await made.pool.refreshTracker();
  assert.equal(seen(made).status, "needs-you");
});

test("HEY-692: each of two runs refused at once keeps its own reason", async () => {
  const made = world({ finished: { pullStates: { [PR]: "merged" } } });
  const [first] = made.store.get().entries;
  const otherPull = `${PR}1`;
  const other = { ...first, ticket: { ...first.ticket, key: "NBF-2" }, outcome: { kind: "ready-pr", prs: [{ repo: "announcement-emulator", url: otherPull }], partial: STEP_ONE } as Outcome, opened: [{ repo: "announcement-emulator", url: otherPull }], pullStates: { [otherPull]: "merged" } } as Entry;
  made.store.set({ ...made.store.get(), entries: [first, other] });
  const codeHost = { ...made.codeHost, readMergedDescription: async (url: string) => { throw new Error(url === otherPull ? "second refusal" : "first refusal"); } };
  const pool = made.restart({ source: made.source, codeHost });
  await pool.refreshTracker();
  made.clock.now = MERGED_AT + HOUR;
  await pool.refreshTracker();
  const reasons = made.store.get().entries.map((entry) => entry.declarationUnread?.why.split(": ").at(-1));
  assert.deepEqual(reasons, ["first refusal", "second refusal"]);
});

test("HEY-692: a restart starts no new hour: a refused read still unread an hour after the merge is in the lane at the next refresh", async () => {
  const made = world();
  await made.restart({ source: made.source, codeHost: refusingOf(made) }).refreshTracker();
  made.clock.now = MERGED_AT + HOUR;
  await made.restart({ source: made.source, codeHost: refusingOf(made) }).refreshTracker();
  assert.deepEqual([seen(made).status, seen(made).line], ["needs-you", REFUSED_SAID]);
});

test("HEY-692: a merge the board recorded late is read for an hour from that record, and its age is still counted from the merge", async () => {
  const made = world({ finished: { pullStates: { [PR]: "merged" } } });
  const mergedAt = MERGED_AT - 4 * HOUR;
  made.store.set({ ...made.store.get(), runLog: { "NBF-1": [{ kind: "merged", url: PR, at: MERGED_AT, mergedAt: new Date(mergedAt).toISOString() }] } });
  await made.pool.refreshTracker();
  made.clock.now = MERGED_AT + HOUR - 1;
  await made.pool.refreshTracker();
  assert.deepEqual([seen(made).status, seen(made).count], ["waiting", 0]);
  made.clock.now = MERGED_AT + HOUR;
  await made.pool.refreshTracker();
  assert.deepEqual([seen(made).status, run(made).declarationUnread?.since], ["needs-you", mergedAt]);
});

test("HEY-408: a read not done in an hour reaches the lane with the age counted from the merge, not from when the run finished", async () => {
  const made = world();
  await made.pool.refreshTracker();
  made.clock.now = MERGED_AT + HOUR - 1;
  await made.pool.refreshTracker();
  assert.deepEqual([seen(made).status, seen(made).count], ["waiting", 0]);
  made.clock.now = MERGED_AT + HOUR + 12 * MINUTE;
  await made.pool.refreshTracker();
  const { status, line, items, checkIn } = seen(made);
  const said = "Off the escalation list: could not read what a11ign/announcement-emulator #2 declared (Closes or Partial:): the code host has not given the merged body in 60 minutes";
  assert.deepEqual([status, line, items[0].since], ["needs-you", said, MERGED_AT]);
  assert.match(checkIn, /\[needs-you\] NBF-1 \(1 h/);
  await made.pool.refreshTracker();
  assert.equal(needsYouEvents(made).length, 1, "a later refresh logs it no second time");
});

test("HEY-408: an overdue read names a linked pull request that is still open and holds it back", async () => {
  const made = world();
  made.tracker.linkPull("NBF-1", "https://github.com/a11ign/lab/pull/7", "open");
  await made.pool.refreshTracker();
  made.clock.now = MERGED_AT + HOUR;
  await made.pool.refreshTracker();
  assert.match(seen(made).line ?? "", /: a11ign\/lab #7, which the tracker links to the ticket, is still open and holds the read back$/);
});

test("HEY-408: an overdue read reaches the lane though the tracker's read never settles", async () => {
  const made = world();
  await made.pool.refreshTracker();
  made.clock.now = MERGED_AT + HOUR;
  assert.equal(seen(made).status, "waiting", "overdue, and no refresh has looked yet");
  const unanswered = Promise.withResolvers<never>();
  const hung = made.restart({ source: { ...made.source, stateTypes: () => unanswered.promise, pullStates: () => unanswered.promise }, codeHost: made.codeHost });
  const refreshing = Promise.allSettled([hung.refreshTracker()]);
  await releasingAfter(() => unanswered.reject(new Error("released")), () => assert.deepEqual([seen(made).status, seen(made).count], ["needs-you", 1]));
  await refreshing;
});

test("HEY-408: a later read that succeeds drops the record and queues the next step in the same refresh", async () => {
  const made = world();
  await made.pool.refreshTracker();
  assert.equal(seen(made).status, "waiting");
  made.clock.now = MERGED_AT + HOUR;
  await made.pool.refreshTracker();
  assert.equal(seen(made).count, 1);
  made.seed(`Refs NBF-1\n\nPartial: ${STEP_ONE}\n`);
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).phase, run(made).steps?.map(({ step }) => step), run(made).declarationUnread, seen(made).count], ["queued", [1], undefined, 0]);
});

test("HEY-408: a body that leaves no step to queue puts the run in the lane in the refresh that reads it, with its usual reason and act", async () => {
  const made = world({ body: "Refs NBF-1\n\nPartial: the docs\n" });
  await made.pool.refreshTracker();
  const { status, items, count, checkIn } = seen(made);
  assert.deepEqual([status, count], ["needs-you", 1]);
  assert.match(items[0].reason, /^Off the escalation list: Partial merged: the docs\. It names no step/);
  assert.match(items[0].act, /^record the person's decision/);
  assert.ok(checkIn.includes("Partial merged: the docs"), checkIn);
});

const OWN_REASONS: readonly (readonly [string, Partial<Entry>, string])[] = [
  ["handed back", { handedBack: "the checks stayed red" }, "the checks stayed red"],
  ["a needs-human outcome", { outcome: { kind: "needs-human", reason: "a secret is missing", escalation: "access" } as Outcome, pullHeads: {}, opened: [{ repo: "announcement-emulator", url: PR }] as Entry["opened"] }, "a secret is missing"],
];

for (const [name, finished, reason] of OWN_REASONS) {
  test(`HEY-408: a run that already needs a person when the merge comes (${name}) stays in the lane, with its own reason`, async () => {
    const made = world({ finished });
    const before = seen(made);
    assert.deepEqual([before.status, before.count], ["needs-you", 1]);
    await made.pool.refreshTracker();
    const { status, items, count, checkIn } = seen(made);
    assert.deepEqual([status, count, run(made).declared, run(made).declarationUnread], ["needs-you", 1, undefined, undefined]);
    assert.ok(items[0].reason.includes(reason), items[0].reason);
    assert.ok(checkIn.includes(reason), checkIn);
  });
}

test("HEY-408: a merge older than an hour when the board first looks is read before anyone is told", async () => {
  const made = world({ finished: { pullStates: { [PR]: "merged" } }, body: `Refs NBF-1\n\nPartial: ${STEP_ONE}\n` });
  made.store.set({ ...made.store.get(), runLog: { "NBF-1": [{ kind: "merged", url: PR, at: MERGED_AT - HOUR }] } });
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).steps?.map(({ step }) => step), needsYouEvents(made)], [[1], []]);
});

test("HEY-408: a run whose ticket a person completed is never read, so it does not wait and no failed read is claimed", async () => {
  const made = world({ finished: { completedBy: "person", pullStates: { [PR]: "merged" } } });
  await made.pool.refreshTracker();
  made.clock.now = MERGED_AT + HOUR;
  await made.pool.refreshTracker();
  assert.deepEqual([seen(made).status, run(made).declarationUnread, needsYouEvents(made)], ["needs-you", undefined, []]);
});

test("HEY-408: a merge older than an hour when the board first looks, and still unread after that look's read, reaches the lane in the same refresh", async () => {
  const made = world({ finished: { pullStates: { [PR]: "merged" } } });
  made.store.set({ ...made.store.get(), runLog: { "NBF-1": [{ kind: "merged", url: PR, at: MERGED_AT - HOUR }] } });
  await made.pool.refreshTracker();
  assert.deepEqual([seen(made).status, run(made).declarationUnread?.since], ["needs-you", MERGED_AT - HOUR]);
});
