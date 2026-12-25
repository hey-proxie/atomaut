// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is the fake in memory, and the state is a temporary directory; nothing is spawned and no network is reached
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { CheckRecord } from "../after-merge/checks.ts";
import { afterMergeChecksPath, saveChecks } from "../after-merge/store.ts";
import { coveredBy } from "../board-filing/covering.ts";
import { boardSignalsPath, loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { ARCHIVE_EVERY_MS, COUNT_EVERY_MS, noteFiled, noteQueued, noteRefused, syncTrackerUpkeep } from "./sweep.ts";
import { loadUpkeep, saveUpkeep } from "./state.ts";
import { reliabilityWatchesPath, saveWatches } from "../reliability/store.ts";
import { newWatch } from "../reliability/watch.ts";
import type { BoardFixture, DoneHook } from "./sweep.types.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const check = (key: string, state: CheckRecord["state"]): CheckRecord => ({ id: `${key}#1`, key, url: null, line: "a line", owner: null, runner: "agent", listedAt: 1, state });

test("A11-535: a ticket completed 8 days ago, with no open sub-issue or pull request and its After-merge checks passed, is archived, and the log says so", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-1")]);
  tracker.closeAt("A11-1", "completed", NOW - 8 * DAY);
  tracker.linkPull("A11-1", "https://github.com/a11ign/agent-org/pull/1", "merged");
  const board = boardOver(tracker);
  saveChecks(afterMergeChecksPath(board.dir), { checks: { "A11-1#1": check("A11-1", "passed") } });
  await board.sweep();
  assert.equal(tracker.isArchived("A11-1"), true);
  assert.deepEqual(board.said, ["archived A11-1: closed 2026-11-27, its After-merge checks passed", "tracker upkeep: archive pass archived 1 of 1 closed tickets old enough; the tracker has not been counted, so closed tickets wait 7 days"]);
  const readTicket = await tracker.read("A11-1");
  assert.equal(readTicket?.key, "A11-1", "an archived ticket is still read by key");
});

test("A11-535: an open ticket, and closed ones with an open sub-issue, an open pull request, an open After-merge check or a run on the board, or closed 3 days ago, are not archived", async () => {
  const tracker = createFakeTracker(["A11-1", "A11-2", "A11-3", "A11-4", "A11-5", "A11-6", "A11-7"].map((key) => fakeTicket(key)));
  tracker.seed(fakeTicket("A11-8", { parent: "A11-2" }));
  for (const key of ["A11-2", "A11-3", "A11-4", "A11-6"]) tracker.closeAt(key, "completed", NOW - 8 * DAY);
  tracker.closeAt("A11-5", "canceled", NOW - 3 * DAY);
  tracker.closeAt("A11-7", "completed", NOW - 9 * DAY);
  tracker.linkPull("A11-3", "https://github.com/a11ign/agent-org/pull/3", "open");
  const queued = enqueue(emptyQueue(3), [fakeTicket("A11-6")], { choice: { model: "opus", effort: "high" }, now: NOW });
  const board = boardOver(tracker, queued);
  saveChecks(afterMergeChecksPath(board.dir), { checks: { "A11-4#1": check("A11-4", "open") } });
  await board.sweep();
  assert.deepEqual(["A11-1", "A11-2", "A11-3", "A11-4", "A11-5", "A11-6"].filter((key) => tracker.isArchived(key)), [], "none of them is archived");
  assert.equal(tracker.isArchived("A11-7"), true, "while a ticket with nothing left open is, in the same pass");
});

test("A11-535: 230 active tickets of a limit of 250 is one tracker-full signal in board-signals.json naming 230 and 250", async () => {
  const tracker = createFakeTracker(Array.from({ length: 230 }, (_, i) => fakeTicket(`A11-${i + 1}`)));
  tracker.setLimit(250);
  const board = boardOver(tracker);
  await board.sweep();
  const signals = loadSignals(board.dir);
  assert.equal(signals.length, 1);
  assert.deepEqual([signals[0].kind, signals[0].since], ["tracker-full", NOW]);
  assert.match(signals[0].reason, /\b230 of its 250\b/);
  assert.deepEqual([loadUpkeep(board.dir).active, loadUpkeep(board.dir).limit], [230, 250]);
});

test("A11-535: a signal from a refused create is gone once a later count reads 200 of 250, and a refusal at the limit stays", async () => {
  const tracker = createFakeTracker(Array.from({ length: 250 }, (_, i) => fakeTicket(`A11-${i + 1}`)));
  tracker.setLimit(250);
  const board = boardOver(tracker);
  noteRefused(board.dir, "Linear answered 400: usage limit exceeded", NOW);
  assert.match(loadSignals(board.dir)[0].reason, /^the tracker refused a new ticket: Linear answered 400: usage limit exceeded/, "the refusal is written at once");
  await board.sweep();
  assert.match(loadSignals(board.dir)[0]?.reason ?? "", /^the tracker refused a new ticket/, "250 of 250 has no room, so the refusal stands");
  for (let i = 201; i <= 250; i += 1) await tracker.archive!(`A11-${i}`);
  board.clock.ms += COUNT_EVERY_MS;
  await board.sweep();
  assert.deepEqual(loadSignals(board.dir), [], "200 of 250 is below the limit and below 90% of it");
  assert.equal(loadUpkeep(board.dir).refused, undefined);
});

test("A11-535: a ticket filed after a refusal ends the signal at once; with no refusal it writes nothing", () => {
  const board = boardOver(createFakeTracker());
  noteFiled(board.dir);
  assert.equal(existsSync(boardSignalsPath(board.dir)), false, "nothing to clear, nothing written");
  noteRefused(board.dir, "usage limit exceeded", NOW);
  noteFiled(board.dir);
  assert.deepEqual(loadSignals(board.dir), []);
});

test("A11-535: the count is made every 15 minutes and the archive pass every 6 hours, not at every refresh", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-1")]);
  const counts: number[] = [];
  const closedReads: number[] = [];
  const source: TicketSource = { ...tracker,
    activeTicketCount: () => { counts.push(1); return tracker.activeTicketCount!(); },
    closedTickets: (before) => { closedReads.push(before); return tracker.closedTickets!(before); } };
  const board = boardOver(source);
  await board.sweep();
  board.clock.ms += COUNT_EVERY_MS - 1;
  await board.sweep();
  assert.deepEqual([counts.length, closedReads.length], [1, 1]);
  board.clock.ms += 1;
  await board.sweep();
  assert.deepEqual([counts.length, closedReads.length], [2, 1]);
  board.clock.ms = NOW + ARCHIVE_EVERY_MS;
  await board.sweep();
  assert.equal(closedReads.length, 2);
  assert.equal(closedReads[1], NOW + ARCHIVE_EVERY_MS - 7 * DAY, "closed tickets are asked for up to 7 days ago");
});

test("A11-535: a refused archive is said and stops the pass; the next pass tries it again", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-1"), fakeTicket("A11-2")]);
  tracker.closeAt("A11-1", "completed", NOW - 9 * DAY);
  tracker.closeAt("A11-2", "completed", NOW - 8 * DAY);
  const refusing = { on: true };
  const source: TicketSource = { ...tracker, archive: async (key) => {
    if (refusing.on) throw new Error(`Linear did not archive ${key}`);
    await tracker.archive!(key);
  } };
  const board = boardOver(source);
  await board.sweep();
  assert.deepEqual(board.said, ["tracker upkeep: the tracker did not archive A11-1, so this pass stops: Linear did not archive A11-1", "tracker upkeep: archive pass archived 0 of 2 closed tickets old enough; the tracker has not been counted, so closed tickets wait 7 days"]);
  assert.deepEqual([tracker.isArchived("A11-1"), tracker.isArchived("A11-2")], [false, false], "A11-2 was not tried after the refusal");
  refusing.on = false;
  board.clock.ms += ARCHIVE_EVERY_MS;
  await board.sweep();
  assert.deepEqual([tracker.isArchived("A11-1"), tracker.isArchived("A11-2")], [true, true]);
});

test("A11-535: a count the tracker cannot answer is said, and the signals are still written from the record", async () => {
  const tracker = createFakeTracker();
  const board = boardOver({ ...tracker, activeTicketCount: () => Promise.reject(new Error("fetch failed")) });
  noteRefused(board.dir, "usage limit exceeded", NOW);
  await board.sweep();
  assert.ok(board.said.includes("tracker upkeep: could not count the tracker's tickets: fetch failed"));
  assert.equal(loadSignals(board.dir).length, 1, "the refusal still stands");
});

test("A11-535: a tracker with none of the upkeep is left alone: no call, no record and no signal", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-1")]);
  const board = boardOver({ assigned: tracker.assigned, read: tracker.read, download: tracker.download });
  await board.sweep();
  assert.equal(existsSync(boardSignalsPath(board.dir)), false);
  assert.deepEqual(board.said, []);
});

test("A11-535: a tracker that cannot say whether pull requests are open archives nothing, and says so", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-1")]);
  tracker.closeAt("A11-1", "completed", NOW - 8 * DAY);
  const board = boardOver({ ...tracker, pullStates: undefined });
  await board.sweep();
  assert.equal(tracker.isArchived("A11-1"), false);
  assert.deepEqual(board.said, ["tracker upkeep: 1 closed tickets were not archived: the tracker cannot say whether their pull requests are open"]);
});

test("A11-535: a refusal recorded while a count is being read is kept, though that count reads below the limit", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-1")]);
  tracker.setLimit(250);
  const holder: BoardFixture = { dir: "", clock: { ms: NOW } };
  const board = boardOver({ ...tracker, activeTicketCount: async () => {
    holder.clock.ms += 1;
    noteRefused(holder.dir, "usage limit exceeded", holder.clock.ms);
    return tracker.activeTicketCount!();
  } });
  Object.assign(holder, { dir: board.dir, clock: board.clock });
  await board.sweep();
  assert.equal(loadUpkeep(board.dir).refused?.message, "usage limit exceeded");
  assert.equal(loadSignals(board.dir).length, 1);
});

test("A11-535: a board-reliability ticket whose watch has not held is not archived, since the watch may still reopen it; once it held, it is", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-1")]);
  tracker.closeAt("A11-1", "completed", NOW - 10 * DAY);
  const board = boardOver(tracker);
  const watch = { ...newWatch({ key: "A11-1", title: "Holds", url: null, origin: "ticket" }, null), state: "watching" as const };
  saveWatches(reliabilityWatchesPath(board.dir), { watches: { "A11-1": watch } });
  await board.sweep();
  assert.equal(tracker.isArchived("A11-1"), false);
  saveWatches(reliabilityWatchesPath(board.dir), { watches: { "A11-1": { ...watch, state: "held" } } });
  board.clock.ms += ARCHIVE_EVERY_MS;
  await board.sweep();
  assert.equal(tracker.isArchived("A11-1"), true);
});

test("A11-535: a refresh that starts while the board's upkeep is still running leaves it to finish, and asks the tracker nothing", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-1")]);
  const counts: number[] = [];
  const answer: DoneHook = { done: () => undefined };
  const held = new Promise<void>((done) => { answer.done = done; });
  const board = boardOver({ ...tracker, activeTicketCount: async () => {
    counts.push(1);
    await held;
    return tracker.activeTicketCount!();
  } });
  const first = board.sweep();
  await board.sweep();
  answer.done();
  await first;
  assert.equal(counts.length, 1);
});

/** A fake tracker of `total` tickets under a limit of 250, the first four closed as HEY-189's fixture says, relative to `NOW`: canceled 1.5 and 0.5 days ago, completed 2.5 and 1.5 days ago. */
function crowdedTracker(total: number) {
  const tracker = createFakeTracker(Array.from({ length: total }, (_, i) => fakeTicket(`A11-${i + 1}`)));
  tracker.setLimit(250);
  tracker.closeAt("A11-1", "canceled", NOW - 1.5 * DAY);
  tracker.closeAt("A11-2", "canceled", NOW - 0.5 * DAY);
  tracker.closeAt("A11-3", "completed", NOW - 2.5 * DAY);
  tracker.closeAt("A11-4", "completed", NOW - 1.5 * DAY);
  return tracker;
}

/** `tracker` with the pass's reads of closed tickets recorded in `closedReads`. */
function recordingClosedReads(tracker: ReturnType<typeof createFakeTracker>) {
  const closedReads: number[] = [];
  const source: TicketSource = { ...tracker, closedTickets: (before) => { closedReads.push(before); return tracker.closedTickets!(before); } };
  return { source, closedReads };
}

test("HEY-189: at 226 of 250, a ticket canceled 1.5 days ago and one completed 2.5 days ago are archived, the older first; those canceled 0.5 and completed 1.5 days ago are kept", async () => {
  const tracker = crowdedTracker(226);
  for (const key of ["A11-2", "A11-4"]) await tracker.link!("A11-100", key, "related");
  const { source, closedReads } = recordingClosedReads(tracker);
  const board = boardOver(source);
  await board.sweep();
  assert.deepEqual(["A11-1", "A11-2", "A11-3", "A11-4"].map((key) => tracker.isArchived(key)), [true, false, true, false]);
  assert.deepEqual(board.said, [
    "archived A11-3: closed 2026-12-03, it has no After-merge checks",
    "archived A11-1: closed 2026-12-04, it has no After-merge checks",
    "tracker upkeep: archive pass archived 2 of 2 closed tickets old enough; the tracker held 226 of 250, so a ticket with no open related one waits 1 hour, else a canceled one 1 day and a done one 2; 222 open, 4 closed, 2 of those kept",
  ]);
  assert.deepEqual(closedReads, [NOW], "a pressed pass asks for every closed ticket, to count the ones it keeps");
});

test("HEY-189: at 226 of 250, a canceled ticket with an open pull request, an open sub-issue, an open After-merge check or a queued run is still kept", async () => {
  const tracker = crowdedTracker(226);
  tracker.seed(fakeTicket("A11-300", { parent: "A11-6" }));
  for (const key of ["A11-5", "A11-6", "A11-7", "A11-8"]) tracker.closeAt(key, "canceled", NOW - 1.5 * DAY);
  tracker.linkPull("A11-5", "https://github.com/a11ign/agent-org/pull/5", "open");
  const board = boardOver(tracker, enqueue(emptyQueue(3), [fakeTicket("A11-8")], { choice: { model: "opus", effort: "high" }, now: NOW }));
  saveChecks(afterMergeChecksPath(board.dir), { checks: { "A11-7#1": check("A11-7", "open") } });
  await board.sweep();
  assert.deepEqual(["A11-5", "A11-6", "A11-7", "A11-8"].filter((key) => tracker.isArchived(key)), []);
  assert.equal(tracker.isArchived("A11-1"), true, "while the one with nothing open is archived");
});

test("HEY-189: at 212 of 250, a ticket canceled 3 days ago and one completed 3 days ago are kept, the pass asks for tickets closed 7 days ago, and says so", async () => {
  const tracker = crowdedTracker(212);
  tracker.closeAt("A11-5", "canceled", NOW - 3 * DAY);
  tracker.closeAt("A11-6", "completed", NOW - 3 * DAY);
  const { source, closedReads } = recordingClosedReads(tracker);
  const board = boardOver(source);
  await board.sweep();
  assert.deepEqual(["A11-1", "A11-3", "A11-5", "A11-6"].filter((key) => tracker.isArchived(key)), []);
  assert.deepEqual(closedReads, [NOW - 7 * DAY]);
  assert.deepEqual(board.said, ["tracker upkeep: archive pass archived 0 of 0 closed tickets old enough; the tracker held 212 of 250, so closed tickets wait 7 days"]);
});

/** A fake tracker of 210 active tickets under a limit of 250, with its count set by a test, its closed reads recorded, and A11-1 canceled 2 days ago. */
function markedTracker() {
  const tracker = createFakeTracker([fakeTicket("A11-1"), fakeTicket("A11-2")]);
  tracker.closeAt("A11-1", "canceled", NOW - 2 * DAY);
  const count = { active: 210 };
  const reads = { closed: 0, failing: false };
  const source: TicketSource = { ...tracker,
    activeTicketCount: async () => ({ active: count.active, limit: 250 }),
    closedTickets: (before) => {
      reads.closed += 1;
      return reads.failing ? Promise.reject(new Error("fetch failed")) : tracker.closedTickets!(before);
    } };
  const board = boardOver(source);
  const countReads = async (active: number) => {
    count.active = active;
    board.clock.ms += COUNT_EVERY_MS;
    await board.sweep();
  };
  return { tracker, board, reads, countReads };
}

/** A board over `source` with its state in a fresh directory, on a clock a test moves, and `queue` on it; every line the upkeep says is kept. */
function boardOver(source: TicketSource, queue: Queue = emptyQueue(3)) {
  const directory = temporaryDirectory("tracker-upkeep-");
  const clock = { ms: NOW };
  const said: string[] = [];
  const context = { source, settings: { stateDir: directory }, now: () => clock.ms, store: { get: () => queue, set: () => undefined } } as unknown as PoolContext;
  return { dir: directory, clock, said, sweep: () => syncTrackerUpkeep(context, (line) => { said.push(line); }) };
}

test("HEY-273: a count reaching 225 of 250 runs one archive pass then, with the short waits, and after a pass that archived nothing the next counts run none", async () => {
  const { tracker, board, reads, countReads } = markedTracker();
  await board.sweep();
  assert.deepEqual([reads.closed, tracker.isArchived("A11-1")], [1, false], "at 210 closed tickets wait 7 days");
  await countReads(225);
  assert.deepEqual([reads.closed, tracker.isArchived("A11-1")], [2, true]);
  for (const active of [226, 224, 225]) await countReads(active);
  assert.equal(reads.closed, 3, "one repeat, since the first pass archived something; it found nothing");
});

test("HEY-273: the mark is armed again once a count falls to 212, 85% of 250 or below", async () => {
  const { board, reads, countReads } = markedTracker();
  await board.sweep();
  await countReads(212);
  await countReads(213);
  assert.equal(reads.closed, 1, "213 is above 85% but the mark was not reached since");
  await countReads(225);
  assert.equal(reads.closed, 2);
  await countReads(212);
  assert.equal(loadUpkeep(board.dir).markPass, undefined);
});

test("HEY-273: a mark pass whose read of the closed tickets fails is tried again at the next refresh", async () => {
  const { tracker, board, reads, countReads } = markedTracker();
  await board.sweep();
  reads.failing = true;
  await countReads(225);
  assert.equal(loadUpkeep(board.dir).markPass, "due");
  reads.failing = false;
  await board.sweep();
  assert.deepEqual([reads.closed, tracker.isArchived("A11-1"), loadUpkeep(board.dir).markPass], [3, true, "done"]);
});

/** A fake tracker of `total` tickets under a limit of 250, the first `done` of them completed 10 days ago. */
function trackerOfDone(total: number, done: number) {
  const tracker = createFakeTracker(Array.from({ length: total }, (_, i) => fakeTicket(`A11-${i + 1}`)));
  tracker.setLimit(250);
  for (let i = 1; i <= done; i += 1) tracker.closeAt(`A11-${i}`, "completed", NOW - 10 * DAY);
  return tracker;
}

test("HEY-293: 60 archivable tickets at 230 of 250 go in two passes on two counts, and each archive is taken off the count at once", async () => {
  const tracker = trackerOfDone(230, 60);
  const board = boardOver(tracker);
  await board.sweep();
  assert.equal(loadUpkeep(board.dir).active, 180, "230 less the 50 of one pass");
  for (let i = 0; i < 50; i += 1) tracker.seed(fakeTicket(`B-${i}`));
  board.clock.ms += COUNT_EVERY_MS - 1;
  await board.sweep();
  assert.equal(tracker.isArchived("A11-60"), false, "no second pass on one count");
  board.clock.ms += 1;
  await board.sweep();
  assert.equal(tracker.isArchived("A11-60"), true);
  assert.equal(loadUpkeep(board.dir).lastArchived, 10);
});

test("HEY-293: a pass that archived nothing is repeated an hour later, not at the next count", async () => {
  const { source, closedReads } = recordingClosedReads(trackerOfDone(230, 0));
  const board = boardOver(source);
  for (let count = 0; count < 4; count += 1) {
    await board.sweep();
    board.clock.ms += COUNT_EVERY_MS;
  }
  assert.equal(closedReads.length, 1);
  await board.sweep();
  assert.equal(closedReads.length, 2);
});

test("HEY-293: a record an older release left at markPass done is asked again at the next count", async () => {
  const tracker = trackerOfDone(230, 1);
  const board = boardOver(tracker);
  saveUpkeep(board.dir, { countedAt: NOW - COUNT_EVERY_MS, active: 234, limit: 250, archivedAt: NOW - 1, markPass: "done" });
  await board.sweep();
  assert.equal(tracker.isArchived("A11-1"), true);
});

test("HEY-293: a pressed pass records the open, closed and kept tickets, and the log line and the signal give them", async () => {
  const tracker = trackerOfDone(230, 3);
  tracker.linkPull("A11-3", "https://github.com/a11ign/agent-org/pull/3", "open");
  const board = boardOver(tracker);
  await board.sweep();
  assert.deepEqual(loadUpkeep(board.dir).split, { open: 227, closed: 3, kept: 1 });
  assert.match(board.said.at(-1)!, /; 227 open, 3 closed, 1 of those kept$/);
  assert.match(loadSignals(board.dir)[0].reason, /holds 228 of its 250 .*227 were open, 3 closed and 1 of those kept$/);
});

test("HEY-293: a ticket filed adds one to the recorded count and the signal says so", () => {
  const board = boardOver(createFakeTracker());
  saveUpkeep(board.dir, { countedAt: NOW, active: 224, limit: 250, archivedAt: null });
  noteFiled(board.dir);
  assert.equal(loadUpkeep(board.dir).active, 225);
  assert.match(loadSignals(board.dir)[0].reason, /225 of its 250/);
});

test("HEY-293: a tracker with no limit runs no early or repeated pass", async () => {
  const tracker = trackerOfDone(230, 3);
  tracker.setLimit(null);
  const { source, closedReads } = recordingClosedReads(tracker);
  const board = boardOver(source);
  for (let count = 0; count < 8; count += 1) {
    await board.sweep();
    board.clock.ms += COUNT_EVERY_MS;
  }
  assert.equal(closedReads.length, 1);
  assert.equal(loadUpkeep(board.dir).markPass, undefined);
});

test("HEY-293: a count drops the places queued writer requests took since the last one", async () => {
  const board = boardOver(trackerOfDone(230, 0));
  saveUpkeep(board.dir, { countedAt: NOW - COUNT_EVERY_MS, active: 230, limit: 250, archivedAt: NOW, queued: 2 });
  await board.sweep();
  assert.equal(loadUpkeep(board.dir).queued, undefined);
});

test("HEY-293: a ticket filed and a request queued while a count is being read are not lost to it", async () => {
  const tracker = trackerOfDone(200, 0);
  const holder = { dir: "" };
  const board = boardOver({ ...tracker, activeTicketCount: async () => {
    noteFiled(holder.dir);
    noteQueued(holder.dir);
    return tracker.activeTicketCount!();
  } });
  holder.dir = board.dir;
  saveUpkeep(board.dir, { countedAt: NOW - COUNT_EVERY_MS, active: 200, limit: 250, archivedAt: NOW });
  await board.sweep();
  assert.deepEqual([loadUpkeep(board.dir).active, loadUpkeep(board.dir).queued], [201, 1]);
});

test("HEY-293: at 226 of 250 a ticket done 2 hours ago is archived with nothing open; one an open ticket relates to is kept, then archived after 2 days; an open pull request or check still keeps one", async () => {
  const tracker = createFakeTracker(Array.from({ length: 226 }, (_, i) => fakeTicket(`A11-${i + 1}`)));
  tracker.setLimit(250);
  for (const key of ["A11-1", "A11-2", "A11-3", "A11-4"]) tracker.closeAt(key, "completed", NOW - DAY / 12);
  await tracker.link!("A11-100", "A11-2", "related");
  tracker.linkPull("A11-3", "https://github.com/a11ign/agent-org/pull/3", "open");
  const board = boardOver(tracker);
  saveChecks(afterMergeChecksPath(board.dir), { checks: { "A11-4#1": check("A11-4", "open") } });
  const archived = () => ["A11-1", "A11-2", "A11-3", "A11-4"].filter((key) => tracker.isArchived(key));
  await board.sweep();
  assert.deepEqual(archived(), ["A11-1"]);
  board.clock.ms += 2 * DAY;
  await board.sweep();
  assert.deepEqual(archived(), ["A11-1", "A11-2"]);
});

test("HEY-293: a ticket archived an hour after it closed still covers a filing of its title for 7 days, and is then forgotten", async () => {
  const tracker = createFakeTracker(Array.from({ length: 226 }, (_, i) => fakeTicket(`A11-${i + 1}`)));
  tracker.setLimit(250);
  tracker.closeAt("A11-1", "canceled", NOW - DAY / 12);
  const board = boardOver(tracker);
  await board.sweep();
  assert.equal(tracker.isArchived("A11-1"), true);
  const recentlyArchived = () => loadUpkeep(board.dir).recentlyArchived ?? {};
  const covering = (at: number) => coveredBy({ source: tracker, at, recentlyArchived }, () => {}, "Ticket A11-1");
  assert.deepEqual(await covering(NOW + DAY), { state: "covered", key: "A11-1" });
  assert.deepEqual(await covering(NOW + 7 * DAY), { state: "clear" });
  tracker.closeAt("A11-2", "completed", NOW + 8 * DAY - DAY / 12);
  board.clock.ms = NOW + 8 * DAY;
  await board.sweep();
  assert.deepEqual(Object.keys(recentlyArchived()), ["A11-2"]);
});
