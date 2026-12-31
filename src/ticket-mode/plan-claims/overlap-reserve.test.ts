import assert from "node:assert/strict";
import { test } from "node:test";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { overlapHits, overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import { reservedBy } from "../board-view/file-holds/overlap-reserve.ts";
import { runActions } from "../board-view/pull-status-and-notes/run-actions.ts";
import { waitNote } from "../board-view/pull-status-and-notes/waits-text.ts";
import { longWaits } from "../board-view/waits/long-waits.ts";
import { holdersOf } from "../idle-fill/detect.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { retry } from "../queue/person-actions/queue-retry.ts";
import { enqueue, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { finish, markRunning, markStarting, recordPaths, resumeQueue, startAnyway } from "../queue/queue-transitions.ts";
import { recordWaits } from "../queue/waits/queue-long-waits.ts";
import { recordReservations } from "../queue/waits/queue-reserve.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { listEntry } from "../queue-view/queue-view.ts";

const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const choice = { model: "opus", effort: "high" };

/** The reservation limit these tests run with: 30 minutes, the setting's default. */
const RESERVE_AFTER_MS = 30 * 60_000;
const MINUTE = 60_000;
/** When T1 is first found waiting on overlap. */
const T0 = Date.UTC(2026, 11, 5, 23, 0);

const FILE_A = "agent-org:src/a.ts";
const FILE_B = "agent-org:src/b.ts";
const FILE_C = "agent-org:src/c.ts";

/**
 * R running on `held`, T1 (a.ts, b.ts) waiting on it, T2 (b.ts) queued after T1 and T3 (c.ts) after T2, the passes up to `minutes` after T0 run. With both files held T1 waits on b.ts too, so its reservation covers it (HEY-297).
 */
function waiting(minutes: number, held: string[] = [FILE_A, FILE_B]): Queue {
  let queue = running(queued({ R: held, T1: [FILE_A, FILE_B], T2: [FILE_B], T3: [FILE_C] }), "R");
  for (const at of [0, minutes]) queue = passAt(queue, at);
  return queue;
}

/** The queue as the pass `minutes` after T0 leaves `queue`. */
const passAt = (queue: Queue, minutes: number): Queue => recordReservations(queue, T0 + minutes * MINUTE, RESERVE_AFTER_MS);

/** `queue` with the run `key` running, as the pool leaves a run it started. */
const running = (queue: Queue, key: string): Queue => markRunning(markStarting(queue, key, { now: 5 }), key, { workspace: "w1", pane: "w1:p1" });

/** A queue of `plans`' tickets in the order given (key to paths), each plan read, each queued one minute after the one before it. */
function queued(plans: Record<string, string[]>): Queue {
  const keys = Object.keys(plans);
  let added = emptyQueue(keys.length + 4);
  for (const [at, key] of keys.entries()) added = enqueue(added, [ticket(key)], { choice, now: 10 + at });
  return recordPaths(resumeQueue(added), new Map(Object.entries(plans)));
}

/** A run that ended with nothing to change, and so holds nothing. */
const DONE = { kind: "checked", reason: "nothing to change" } as const;

/** `queue` after R, which finished and holds nothing. */
const afterR = (queue: Queue): Queue => finish(queue, "R", { outcome: DONE, now: T0 + 41 * MINUTE });

/** The ticket keys of `entries`, in order. */
const keys = (entries: readonly Entry[]): string[] => entries.map((entry) => entry.ticket.key);
/** The run `key` of `queue`. */
const entryOf = (queue: Queue, key: string): Entry => queue.entries.find((entry) => entry.ticket.key === key) as Entry;

test("A11-556: T1 waits on overlap past X, so a newer T2 that overlaps T1 does not start when R finishes, and T1 does", () => {
  const reserved = afterR(waiting(40));
  assert.equal(entryOf(reserved, "T1").overlapSince, T0, "it began to wait at the first pass");
  assert.equal(entryOf(reserved, "T1").reservedSince, T0 + 40 * MINUTE, "and holds a reservation from the pass that found it past X");
  assert.ok(keys(nextStarts(reserved, { load: 0, cores: 14 })).includes("T1"), "T1 starts");
  assert.ok(!keys(nextStarts(reserved, { load: 0, cores: 14 })).includes("T2"), "T2 does not");
  assert.equal(waitNote(entryOf(reserved, "T2"), reserved.entries), "Reserved by T1 since 23:40 UTC: both touch src/b.ts; Holds a reservation since 23:40 UTC on src/b.ts: newer runs that touch it wait");
  assert.equal(waitNote(entryOf(reserved, "T1"), reserved.entries), null, "T1 waits on nothing now, so its card says nothing of a reservation it no longer needs");
});

test("A11-556: T3, newer than T1 and touching none of its files, starts although T1 holds a reservation", () => {
  const reserved = afterR(waiting(40));
  assert.deepEqual(keys(nextStarts(reserved, { load: 0, cores: 14 })), ["T1", "T3"]);
  assert.equal(reservedBy(entryOf(reserved, "T3"), reserved.entries), null);
});

test("A11-556: below X, T2 may start as it does today, and T1 holds no reservation", () => {
  const early = waiting(10, [FILE_A]);
  assert.equal(entryOf(early, "T1").reservedSince, undefined);
  assert.equal(entryOf(early, "T1").overlapSince, T0);
  assert.deepEqual(keys(nextStarts(early, { load: 0, cores: 14 })), ["T2", "T3"], "T1 waits on R, the others start");
  assert.equal(waitNote(entryOf(early, "T2"), early.entries), null);
});

test("A11-556: a reservation holds back a newer run before its holder finishes too, and Runs are never stopped for it", () => {
  const waited = waiting(40);
  const reserved = { ...waited, entries: waited.entries.map((entry) => (entry.ticket.key === "R" ? { ...entry, paths: [FILE_A] } : entry)) };
  assert.equal(overlapWait(entryOf(reserved, "T2"), reserved.entries), null, "R no longer holds b.ts, so only T1's reservation can hold T2");
  assert.deepEqual(keys(nextStarts(reserved, { load: 0, cores: 14 })), ["T3"], "R keeps running, T1 waits for it, T2 waits for T1, T3 starts");
  assert.equal(entryOf(reserved, "R").phase, "running");
  assert.match(waitNote(entryOf(reserved, "T1"), reserved.entries) ?? "", /^Waits (on|for) R.*; Holds a reservation since 23:40 UTC on src\/a\.ts, src\/b\.ts: newer runs that touch them wait$/);
});

test("A11-556: a run's wait keeps its start when the run it waits on changes (R ends, and R2, which it also overlaps, starts), and it holds a reservation X after that first start", () => {
  const first = passAt(running(queued({ R: [FILE_A], R2: [FILE_B], T1: [FILE_A, FILE_B] }), "R"), 0);
  const second = passAt(finish(running(first, "R2"), "R", { outcome: { kind: "checked", reason: "nothing to change" }, now: T0 + 20 * MINUTE }), 20);
  assert.equal(entryOf(second, "T1").overlapSince, T0, "the first start is kept although the holder changed");
  assert.equal(entryOf(second, "T1").reservedSince, undefined, "20 minutes is below X");
  const third = passAt(second, 30);
  assert.equal(entryOf(third, "T1").overlapSince, T0);
  assert.equal(entryOf(third, "T1").reservedSince, T0 + 30 * MINUTE, "X after the first start, whichever run it waited on");
});

test("A11-556: a run that waits on no files has neither time, and a run that stops waiting loses them", () => {
  const waited = waiting(40);
  assert.equal(entryOf(waited, "T3").overlapSince, undefined, "T3 waits on nothing");
  assert.equal(entryOf(waited, "R").reservedSince, undefined, "a running run has none");
  const freed = passAt(afterR(waited), 41);
  assert.equal(entryOf(freed, "T1").overlapSince, undefined, "T1 is held by nothing once R is gone");
  assert.equal(entryOf(freed, "T1").reservedSince, undefined);
  assert.equal(entryOf(freed, "T1").waitedPaths, undefined);
  assert.equal(entryOf(freed, "T2").overlapSince, T0, "T2 waited on R and now waits on T1's reservation, which counts as a wait on files");
});

test("A11-556: a pass that finds the same waits returns the same queue", () => {
  const reserved = passAt(waiting(40), 40);
  assert.equal(recordReservations(reserved, T0 + 40 * MINUTE, RESERVE_AFTER_MS), reserved);
  assert.equal(recordReservations(reserved, T0 + 45 * MINUTE, RESERVE_AFTER_MS), reserved, "and later ones keep both times");
});

test("A11-556: reservations go oldest first: T5 and the newer reservation T4 are held by T1", () => {
  const all = queued({ T1: [FILE_A], T4: [FILE_A], T5: [FILE_A] });
  const entries = all.entries.map((entry) => ({ ...entry, ...(entry.ticket.key === "T1" ? { reservedSince: 100 } : (entry.ticket.key === "T4" ? { reservedSince: 200 } : {})) }));
  assert.equal(reservedBy(entries[2], entries)?.key, "T1", "T5 has the oldest of the two reservations over it");
  assert.equal(reservedBy(entries[1], entries)?.key, "T1");
  assert.equal(reservedBy(entries[0], entries), null, "the oldest reservation is held by none");
  assert.deepEqual(keys(nextStarts({ ...all, entries }, { load: 0, cores: 14 })), ["T1"], "so only the oldest starts");
});

test("A11-556: a run older than the reservation is not held by it, and two reservations begun together are told apart by when they were queued", () => {
  const all = queued({ T1: [FILE_A], T2: [FILE_A] });
  const [older, newer] = all.entries;
  assert.equal(reservedBy(older, [older, { ...newer, reservedSince: 500 }]), null, "queued earlier than the reserving run");
  const both = [{ ...older, reservedSince: 500 }, { ...newer, reservedSince: 500 }];
  assert.equal(reservedBy(both[1], both)?.key, "T1");
  assert.equal(reservedBy(both[0], both), null);
  const together = [{ ...older, reservedSince: 500 }, { ...newer, queuedAt: older.queuedAt, reservedSince: 500 }];
  assert.equal(reservedBy(together[1], together)?.key, "T1", "queued at the same moment, the later in the queue is the newer");
  assert.equal(reservedBy(together[0], together), null);
});

test("A11-556: runs sequenced on purpose are not held against each other by a reservation", () => {
  const all = queued({ T1: [FILE_A], T2: [FILE_A] });
  const [first, second] = all.entries;
  const blocked = { ...second, blockers: [{ key: "T1", state: "started", status: "In Progress", pulls: {} }] } as Entry;
  assert.equal(reservedBy(blocked, [{ ...first, reservedSince: 500 }, blocked]), null);
});

test("A11-556: a reservation holds a whole repository's newer runs when the reserving run's files are not known", () => {
  const all = queued({ T1: [], T2: [FILE_B] });
  const [first, second] = all.entries.map((entry) => ({ ...entry, plannedRepo: "agent-org" }));
  assert.deepEqual(first.paths, [], "T1 names no file");
  const held = reservedBy(second, [{ ...first, reservedSince: 500 }, second]);
  assert.equal(held?.key, "T1");
  assert.equal(held?.repoWide, "agent-org");
});

test("A11-556: Start anyway passes a reservation: T2 records an override naming T1 and the shared file, and starts", () => {
  const reserved = afterR(waiting(40));
  assert.deepEqual(runActions(entryOf(reserved, "T2"), undefined, reserved.entries), ["start-anyway", "remove"]);
  const started = startAnyway(reserved, "T2", T0 + 42 * MINUTE);
  assert.deepEqual(entryOf(started, "T2").overlapOverride, { holder: "T1", pull: null, path: "src/b.ts", at: T0 + 42 * MINUTE });
  assert.deepEqual(keys(nextStarts(started, { load: 0, cores: 14 })), ["T1", "T2", "T3"]);
  assert.throws(() => startAnyway(reserved, "T3", T0 + 42 * MINUTE), /nothing overlaps T3 now/);
});

/** `queue` with every entry marked as generating the `generated` files. */
const stamp = (queue: Queue, generated: string[]): Queue => ({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, generated })) });

/** `queue` with T1 reserved from 500. */
const reserve = (queue: Queue): Queue => ({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === "T1" ? { ...entry, reservedSince: 500 } : entry)) });

/** Whether a new ticket that names `path` is held by a reservation in `queue`. */
const isHeldBy = (queue: Queue, path: string): boolean => {
  const candidate = { ticket: ticket("NEW"), phase: "queued", paths: [path] } as unknown as Entry;
  return overlapHits(candidate, holdersOf({ ...queue, entries: queue.entries.filter((entry) => entry.ticket.key === "T1") })).length > 0;
};

test("A11-556: a file the repository declares generated is not held by a reservation", () => {
  const SUPPRESSIONS = "agent-org:eslint-suppressions.json";
  const sharing = queued({ T1: [FILE_A, SUPPRESSIONS], T2: [SUPPRESSIONS] });
  const undeclared = reserve(sharing).entries;
  assert.deepEqual(reservedBy(undeclared[1], undeclared), { key: "T1", since: 500, overlaps: ["eslint-suppressions.json"] }, "undeclared, the shared file holds T2");
  const declared = reserve(stamp(sharing, [SUPPRESSIONS])).entries;
  assert.equal(reservedBy(declared[1], declared), null, "declared, it does not");
  assert.deepEqual(keys(nextStarts({ ...sharing, entries: declared }, { load: 0, cores: 14 })), ["T1", "T2"]);
});

test("A11-556: the page is sent both times, and offers Start anyway for the held run", () => {
  const reserved = afterR(waiting(40));
  const sent = reserved.entries.map((entry) => listEntry(entry));
  const t1 = sent.find((entry) => entry.ticket.key === "T1") as Entry;
  assert.deepEqual([t1.overlapSince, t1.reservedSince], [T0, T0 + 40 * MINUTE]);
  const t2 = sent.find((entry) => entry.ticket.key === "T2") as Entry;
  assert.deepEqual(runActions(t2, undefined, sent as Entry[]), ["start-anyway", "remove"]);
  assert.equal(waitNote(t2, sent as Entry[]), "Reserved by T1 since 23:40 UTC: both touch src/b.ts; Holds a reservation since 23:40 UTC on src/b.ts: newer runs that touch it wait");
});

test("A11-556: the pool records the times each tick with tickets.overlapReserveMinutes, and when the holder ends the oldest waiting run starts and the newer one does not", async () => {
  const clock = { now: T0 };
  const made = poolFixture({ keys: ["NBF-1", "NBF-2", "NBF-3"], now: () => clock.now, max: 5, tickets: { overlapReserveMinutes: 20 } });
  const FILES = ["lab:middleware/package.json"];
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, paths: FILES, blockers: [] })) });
  await made.pool.tick();
  assert.deepEqual(made.entry("NBF-2").overlapSince, T0, "the waiting run's wait began at the first tick");
  assert.equal(made.entry("NBF-2").reservedSince, undefined, "the first tick is below the 20 minutes the machine names");
  clock.now += 20 * MINUTE;
  await made.pool.tick();
  assert.equal(made.entry("NBF-2").reservedSince, clock.now, "20 minutes holds a reservation");
  assert.equal(reservedBy(made.entry("NBF-3"), made.store.get().entries)?.key, "NBF-2", "and the newer run waiting on the same files is held behind it");
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => (entry.ticket.key === "NBF-1" ? { ...entry, paths: [], phase: "finished" as const, outcome: { kind: "checked" as const, reason: "x" } } : entry)) });
  await made.pool.tick();
  assert.ok(["starting", "running"].includes(made.entry("NBF-2").phase), "NBF-2 starts when NBF-1 is done");
  assert.equal(made.entry("NBF-3").phase, "queued", "NBF-3 does not start beside it");
  assert.equal(made.entry("NBF-2").reservedSince, undefined, "a run that started holds no reservation");
});

test("A11-556: a run held only by a reservation has its wait recorded and listed like any wait on files", () => {
  const reserved = afterR(waiting(40));
  const recorded = recordWaits(reserved, T0 + 42 * MINUTE);
  assert.deepEqual(entryOf(recorded, "T2").waitSince, { on: "T1", since: T0 + 42 * MINUTE });
  const [wait, ...rest] = longWaits(recordWaits(reserved, T0).entries, T0 + 3 * 60 * MINUTE);
  assert.equal(rest.length, 0);
  assert.deepEqual([wait.key, wait.on, wait.kind], ["T2", "T1", "files"]);
});

test("A11-556: a run the board gives back after a wait cycle starts with no overlap time and no reservation", () => {
  const held = entryOf(afterR(waiting(40)), "T1");
  assert.equal(held.reservedSince, T0 + 40 * MINUTE);
  const round = { ...held, phase: "finished", outcome: { kind: "failed", reason: "x" }, cycleRound: { id: "T1,T2", sentence: "s", edges: [], before: held } } as unknown as Entry;
  const back = entryOf(retry({ ...emptyQueue(3), entries: [round] }, "T1", { now: T0 + 50 * MINUTE }), "T1");
  assert.equal(back.phase, "queued");
  assert.deepEqual([back.overlapSince, back.reservedSince], [undefined, undefined]);
});

test("HEY-297: a newer run starts on a file the oldest run does not wait on, though the oldest holds a reservation", () => {
  const reserved = waiting(40, [FILE_A]);
  assert.deepEqual(entryOf(reserved, "T1").waitedPaths, [FILE_A]);
  assert.deepEqual(keys(nextStarts(reserved, { load: 0, cores: 14 })), ["T2", "T3"]);
  assert.equal(waitNote(entryOf(reserved, "T1"), reserved.entries), "Waits on R: both touch src/a.ts; still held: it is at work; Holds a reservation since 23:40 UTC on src/a.ts: newer runs that touch it wait");
});

test("HEY-297: the oldest run gets all its files although newer runs keep arriving for them", () => {
  const taken = running(waiting(40, [FILE_A]), "T2");
  const later = recordPaths(enqueue(taken, [ticket("T4")], { choice, now: 100 }), new Map([["T4", [FILE_B]]]));
  const grown = passAt(later, 41);
  assert.deepEqual(entryOf(grown, "T1").waitedPaths, [FILE_A, FILE_B], "the file T2 took is now one T1 waits on");
  assert.equal(waitNote(entryOf(grown, "T4"), grown.entries), "Waits on T2: both touch src/b.ts; still held: it is at work");
  assert.equal(reservedBy(entryOf(grown, "T4"), grown.entries)?.key, "T1", "no newer run takes it from T1 again");
  const ended = passAt(finish(finish(grown, "R", { outcome: DONE, now: T0 + 42 * MINUTE }), "T2", { outcome: DONE, now: T0 + 43 * MINUTE }), 43);
  assert.deepEqual(keys(nextStarts(ended, { load: 0, cores: 14 })), ["T1", "T3"], "T1 starts, and T4 does not");
});

test("HEY-297: the list only grows while the wait lasts, so a file its holder let go stays reserved", () => {
  const reserved = waiting(40);
  const freed = passAt(afterR(reserved), 41);
  assert.equal(entryOf(freed, "T1").waitedPaths, undefined, "a run that waits on nothing has no list");
  const still = { ...reserved, entries: reserved.entries.map((entry) => (entry.ticket.key === "R" ? { ...entry, paths: [FILE_A] } : entry)) };
  assert.deepEqual(entryOf(passAt(still, 41), "T1").waitedPaths, [FILE_A, FILE_B]);
});

test("HEY-297: a file a new plan drops is dropped from the reservation", () => {
  const reserved = waiting(40);
  const replanned = recordPaths(reserved, new Map([["T1", [FILE_A]]]));
  assert.equal(reservedBy(entryOf(replanned, "T2"), replanned.entries), null);
  assert.equal(reservedBy(entryOf(reserved, "T2"), reserved.entries)?.key, "T1", "it was held before");
});

test("HEY-297: a wait that names no file, and a queue saved with no list, reserve the whole claim", () => {
  const reserved = waiting(40, [FILE_A]);
  const patched = (patch: Partial<Entry>): readonly Entry[] => reserved.entries.map((entry) => (entry.ticket.key === "T1" ? { ...entry, ...patch } : entry));
  for (const patch of [{ waitedUnnamed: true as const }, { waitedPaths: undefined }]) {
    const entries = patched(patch);
    assert.equal(reservedBy(entries[2], entries)?.key, "T1");
  }
  const unread = running(queued({ R: [], T1: [FILE_A, FILE_B] }), "R");
  const repositoryHeld = { ...unread, entries: unread.entries.map((entry) => ({ ...entry, plannedRepo: "agent-org" })) };
  assert.equal(entryOf(passAt(repositoryHeld, 0), "T1").waitedUnnamed, true);
});

test("HEY-297: the card of a run that holds a reservation names at most five files, then how many more", () => {
  const files = [1, 2, 3, 4, 5, 6].map((n) => `agent-org:src/${n}.ts`);
  const all = passAt(running(queued({ R: files, T1: files }), "R"), 0);
  const note = waitNote(entryOf(passAt(all, 30), "T1"), passAt(all, 30).entries) ?? "";
  assert.ok(note.endsWith("on src/1.ts, src/2.ts, src/3.ts, src/4.ts, src/5.ts, and 1 more: newer runs that touch them wait"), note);
});

test("HEY-297: the page is sent the files a reservation covers, so it words the hold as the pool decides it", () => {
  const reserved = waiting(40, [FILE_A]);
  const sent = reserved.entries.map((entry) => listEntry(entry)) as Entry[];
  assert.deepEqual(sent.find((entry) => entry.ticket.key === "T1")?.waitedPaths, [FILE_A]);
  assert.equal(reservedBy(sent[2], sent), null);
});

test("HEY-319: a queued run's folder claim holds nobody, and its card names no folder as reserved", () => {
  const folder = "agent-org:src/";
  const base = running(queued({ R: [FILE_A], T1: [folder], T2: [FILE_B] }), "R");
  let reserved = base;
  for (const at of [0, 40]) reserved = passAt(reserved, at);
  assert.deepEqual(entryOf(reserved, "T1").waitedPaths, [folder]);
  assert.equal(reservedBy(entryOf(reserved, "T2"), reserved.entries), null);
  assert.equal(waitNote(entryOf(reserved, "T1"), reserved.entries), "Waits on R: both touch src/a.ts; a folder claim, not a shared file: narrow T1's `src/` in its plan; still held: it is at work");
  const unnamed = reserved.entries.map((entry) => (entry.ticket.key === "T1" ? { ...entry, waitedUnnamed: true as const } : entry));
  assert.equal(reservedBy(unnamed[2], unnamed), null, "and none when its wait names no file");
});

test("HEY-297: the idle fill counts a reserving run as holding what it reserves, and no other file of its plan", () => {
  const narrow = waiting(40, [FILE_A]);
  assert.deepEqual([isHeldBy(narrow, FILE_A), isHeldBy(narrow, FILE_B)], [true, false]);
  const gone = recordPaths(narrow, new Map([["T1", [FILE_B]]]));
  assert.equal(isHeldBy({ ...gone, entries: gone.entries.map((entry) => ({ ...entry, projectRepo: "agent-org" })) }, FILE_C), false, "a reservation that covers nothing holds no repository");
});
