/** module: which queued run is offered the next free slot (HEY-276) -- the priority, then the kind of run, then the longest wait, with one level up for each day waited */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { requeueForUpdate } from "../queue/queue-pins.ts";
import { markStarting } from "../queue/queue-transitions.ts";
import { logEvent } from "../queue/run-log.ts";
import { cycleRoundStarted } from "../queue/waits/queue-cycle.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { startPlaces } from "./start-place.ts";

const NOW = Date.UTC(2026, 11, 22, 15, 10);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const [URGENT, HIGH, MEDIUM, LOW, NONE] = [1, 2, 3, 4, 0];
const PULL = { repo: "atomaut", url: "https://github.com/hey-proxie/atomaut/pull/1" };

/** A queued run of ticket `key` that can start, of `standing`: its priority, and how long ago it was queued. `over` replaces its fields. */
const queued = (key: string, standing: readonly [priority: number, waited: number], over: Partial<Entry> = {}): Entry => ({
  ticket: { key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Todo", statusOrder: 0, team: "HEY", project: null, priority: standing[0] } as Ticket,
  repos: [], model: "opus", effort: "high", phase: "queued", queuedAt: NOW - standing[1], blockers: [], blockersReadAt: NOW, paths: [], ...over,
});
const FEEDBACK_ROUND: Partial<Entry> = { review: [PULL], feedback: "rename it" };
const DECISIONS_ROUND: Partial<Entry> = { review: [PULL], decisions: true };
const NEXT_STEP: Partial<Entry> = { steps: [{ step: 1, prs: [PULL.url] }] as unknown as Entry["steps"] };

const queueOf = (entries: readonly Entry[], max = 1): Queue => ({ ...emptyQueue(max), paused: false, entries });
/** The keys of `entries` in the order they start at `now`, as each takes the one slot in turn. */
function startOrder(entries: readonly Entry[]): string[] {
  const [first] = nextStarts(queueOf(entries), { load: 0, cores: 4, now: NOW });
  return first === undefined ? [] : [first.ticket.key, ...startOrder(entries.filter((entry) => entry.ticket.key !== first.ticket.key))];
}

test("HEY-679: a feedback round takes the free slot before an urgent new ticket, which goes before a lower-priority next step", () => {
  const entries = [queued("HEY-265", [HIGH, 90 * MINUTE], FEEDBACK_ROUND), queued("HEY-267", [MEDIUM, 80 * MINUTE], NEXT_STEP), queued("HEY-274", [URGENT, 28 * MINUTE])];
  assert.deepEqual(startOrder(entries), ["HEY-265", "HEY-274", "HEY-267"]);
});

test("HEY-276: the priorities start in the order urgent, high, medium, low, none", () => {
  const entries = [queued("N", [NONE, MINUTE]), queued("L", [LOW, MINUTE]), queued("M", [MEDIUM, MINUTE]), queued("H", [HIGH, MINUTE]), queued("U", [URGENT, MINUTE])];
  assert.deepEqual(startOrder(entries), ["U", "H", "M", "L", "N"]);
});

test("HEY-276: at one priority, rounds and next steps go first, then the oldest", () => {
  const entries = [queued("NEW", [HIGH, 10 * MINUTE]), queued("OLD", [HIGH, 50 * MINUTE]), queued("STEP", [HIGH, 5 * MINUTE], NEXT_STEP), queued("ROUND", [HIGH, 6 * MINUTE], FEEDBACK_ROUND), queued("DECISIONS", [HIGH, MINUTE], DECISIONS_ROUND)];
  assert.deepEqual(startOrder(entries), ["DECISIONS", "ROUND", "STEP", "OLD", "NEW"]);
});

test("HEY-276: a run the board stopped at work starts before the runs of its priority that were only waiting, and not before a higher one", () => {
  const working = { ...queued("STOPPED", [HIGH, 60 * MINUTE]), phase: "running" } as Entry;
  const waiting = [queued("OLD", [HIGH, 50 * MINUTE]), queued("ROUND", [HIGH, 40 * MINUTE], FEEDBACK_ROUND), queued("URGENT", [URGENT, MINUTE])];
  const stopped = requeueForUpdate(queueOf([...waiting, working]), "STOPPED", { target: "v0.429.0", now: NOW });
  assert.deepEqual(startOrder(stopped.entries), ["ROUND", "URGENT", "STOPPED", "OLD"], "the round on an open pull request goes before the stopped run, which has none");
  const queuedLater = stopped.entries.map((entry) => (entry.ticket.key === "STOPPED" ? { ...entry, queuedAt: NOW + 1 } : entry));
  assert.deepEqual(startOrder(queuedLater), ["ROUND", "URGENT", "OLD", "STOPPED"], "the mark ends with the queueing it was made for");
});

test("HEY-276: the planner's round for a wait cycle holds the place of the run it replaced", () => {
  const replaced = queueOf([queued("SEAT", [MEDIUM, 50 * MINUTE]), queued("OTHER", [MEDIUM, 10 * MINUTE])]);
  const round = cycleRoundStarted(replaced, "SEAT", { id: "c1", sentence: "SEAT waits on itself", edges: [], now: NOW });
  assert.deepEqual(startOrder(round.entries), ["SEAT", "OTHER"]);
});

test("HEY-276: an urgent run that has been planned goes on to its first step before another urgent run, and one of a lower priority keeps its place by age", () => {
  const planned = (key: string, priority: number): Entry => queued(key, [priority, MINUTE], { planned: true });
  assert.deepEqual(startOrder([queued("URGENT-NEW", [URGENT, 9 * MINUTE]), planned("URGENT-PLANNED", URGENT)]), ["URGENT-PLANNED", "URGENT-NEW"]);
  assert.deepEqual(startOrder([planned("URGENT-PLANNED", URGENT), queued("PLAIN-ROUND", [NONE, MINUTE], FEEDBACK_ROUND)]), ["PLAIN-ROUND", "URGENT-PLANNED"], "a round of no priority too");
  assert.deepEqual(startOrder([queued("URGENT-ROUND", [URGENT, 9 * MINUTE], FEEDBACK_ROUND), planned("URGENT-PLANNED", URGENT)]), ["URGENT-ROUND", "URGENT-PLANNED"], "not before a run on an open pull request (HEY-679)");
  const above = queued("ABOVE", [NONE, MINUTE], { phase: "finished", outcome: { kind: "ready-pr", prs: [PULL] }, stackBase: { key: "BASE", repo: "atomaut", branch: "base" } as Entry["stackBase"] });
  assert.deepEqual(startOrder([above, queued("BASE", [URGENT, 9 * MINUTE]), planned("URGENT-PLANNED", URGENT)]), ["URGENT-PLANNED", "BASE"], "one with a run stacked on it included");
  assert.deepEqual(startOrder([queued("HIGH-OLD", [HIGH, 9 * MINUTE]), planned("HIGH-PLANNED", HIGH)]), ["HIGH-OLD", "HIGH-PLANNED"]);
});

test("HEY-276: a run whose queueing nobody recorded keeps the level of its ticket, and its place can be served", () => {
  const unrecorded = queued("UNRECORDED", [LOW, 0], { queuedAt: undefined as unknown as number });
  assert.deepEqual(startOrder([unrecorded, queued("MEDIUM", [MEDIUM, MINUTE])]), ["MEDIUM", "UNRECORDED"]);
  assert.equal(startPlaces(queueOf([unrecorded]), NOW).get("UNRECORDED")?.reason, "low, queued at a time not recorded");
});

test("HEY-450: a Decisions round on an open pull request passes a new ticket of a higher priority, and not a round of one", () => {
  const decisions = queued("DECISIONS", [MEDIUM, 9 * MINUTE], DECISIONS_ROUND);
  assert.deepEqual(startOrder([decisions, queued("HIGH", [HIGH, MINUTE])]), ["DECISIONS", "HIGH"]);
  assert.deepEqual(startOrder([decisions, queued("HIGH-ROUND", [HIGH, MINUTE], FEEDBACK_ROUND)]), ["HIGH-ROUND", "DECISIONS"]);
});

test("HEY-276: runs queued at the same time keep their places in the queue", () => {
  assert.deepEqual(startOrder([queued("B", [LOW, MINUTE]), queued("A", [LOW, MINUTE]), queued("C", [LOW, MINUTE])]), ["B", "A", "C"]);
});

test("HEY-276: a run moves up one level after 24 hours, and not a minute before", () => {
  const fresh = queued("MEDIUM-ROUND", [MEDIUM, MINUTE], FEEDBACK_ROUND);
  const waited = (ms: number): Entry => queued("LOW-ROUND", [LOW, ms], FEEDBACK_ROUND);
  assert.deepEqual(startOrder([fresh, waited(DAY - MINUTE)]), ["MEDIUM-ROUND", "LOW-ROUND"], "a minute short of a day it is still low");
  assert.deepEqual(startOrder([fresh, waited(DAY)]), ["LOW-ROUND", "MEDIUM-ROUND"], "at 24 hours it counts as medium, and has waited longer");
  const high = queued("HIGH-ROUND", [HIGH, MINUTE], FEEDBACK_ROUND);
  assert.deepEqual(startOrder([high, waited(2 * DAY - MINUTE)]), ["HIGH-ROUND", "LOW-ROUND"], "one level only on the first day");
  assert.deepEqual(startOrder([high, waited(2 * DAY)]), ["LOW-ROUND", "HIGH-ROUND"], "and one more after the second");
});

test("HEY-276: a run filed urgent stays ahead of one that moved up to urgent and waited longer, among new work and among rounds", () => {
  assert.deepEqual(startOrder([queued("RAISED", [LOW, 30 * DAY]), queued("FILED", [URGENT, MINUTE])]), ["FILED", "RAISED"]);
  assert.deepEqual(startOrder([queued("RAISED", [LOW, 30 * DAY], FEEDBACK_ROUND), queued("FILED", [URGENT, MINUTE], FEEDBACK_ROUND)]), ["FILED", "RAISED"]);
});

test("HEY-276: without a clock no run moves up", () => {
  const starts = nextStarts(queueOf([queued("LOW", [LOW, 9 * DAY]), queued("MEDIUM", [MEDIUM, MINUTE])]), { load: 0, cores: 4 });
  assert.deepEqual(starts.map((entry) => entry.ticket.key), ["MEDIUM"]);
});

test("HEY-276: an urgent run that cannot start is passed over, and takes no slot from one that can", () => {
  const blocked = queued("BLOCKED", [URGENT, DAY], { blockers: [{ key: "HEY-1", state: "started", status: "In Progress" }] as unknown as Entry["blockers"] });
  assert.deepEqual(startOrder([blocked, queued("LOW", [LOW, MINUTE])]), ["LOW"]);
});

test("HEY-276: a batch counts at the level of its highest-priority member that can start", () => {
  const batch = (key: string, priority: number, over: Partial<Entry> = {}): Entry => queued(key, [priority, MINUTE], { batch: "b1", plan: { model: "opus", effort: "max" }, ...over });
  const other = queued("HIGH", [HIGH, 5 * MINUTE]);
  const firstStarts = (entries: readonly Entry[]): string[] => nextStarts(queueOf([other, ...entries]), { load: 0, cores: 4, now: NOW }).map((entry) => entry.ticket.key);
  assert.deepEqual(firstStarts([batch("B-LOW", LOW), batch("B-URGENT", URGENT)]), ["B-LOW", "B-URGENT"], "the whole batch, in queue order, in its one slot");
  const held = batch("B-URGENT", URGENT, { blockers: undefined, blockersReadAt: undefined });
  assert.deepEqual(firstStarts([batch("B-LOW", LOW), held]), ["HIGH"], "its urgent member cannot start, so the batch counts as low");
});

test("HEY-276: a run with a pull request stacked on it goes first within its level, and not ahead of a higher one", () => {
  const above = queued("ABOVE", [NONE, MINUTE], { phase: "finished", outcome: { kind: "ready-pr", prs: [PULL] }, stackBase: { key: "BASE", repo: "atomaut", branch: "base" } as Entry["stackBase"] });
  const entries = [above, queued("OLDER", [MEDIUM, 9 * MINUTE]), queued("BASE", [MEDIUM, MINUTE]), queued("HIGH", [HIGH, MINUTE])];
  assert.deepEqual(startOrder(entries), ["HIGH", "BASE", "OLDER"]);
});

test("HEY-276: the places served are the order the pool starts runs in, each with its reason", () => {
  const entries = [queued("RAISED", [LOW, DAY]), queued("ROUND", [HIGH, 9 * MINUTE], FEEDBACK_ROUND), queued("FIRST", [URGENT, 28 * MINUTE]), queued("HELD", [URGENT, MINUTE], { blockers: undefined })];
  const places = startPlaces(queueOf(entries), NOW);
  assert.deepEqual([...places].toSorted(([, one], [, two]) => one.place - two.place).map(([key]) => key), startOrder(entries));
  assert.deepEqual(Object.fromEntries(places), {
    ROUND: { place: 1, reason: "high, a feedback round, before new tickets, as its pull request is open" },
    FIRST: { place: 2, reason: "urgent, queued 14:42Z" },
    RAISED: { place: 3, reason: "medium, up from low after 24 h, queued 2026-12-21 15:10Z" },
  });
});

test("HEY-276: a paused queue serves no place, and a run too big for the host has none", () => {
  const entries = [queued("BIG", [URGENT, MINUTE], { fitWait: { wait: "w", brief: "b" } as Entry["fitWait"] }), queued("SMALL", [LOW, MINUTE])];
  assert.deepEqual([...startPlaces({ ...queueOf(entries), paused: true }, NOW)], []);
  assert.deepEqual([...startPlaces(queueOf(entries), NOW)].map(([key, { place }]) => [key, place]), [["SMALL", 1]]);
});

test("HEY-276: the tickets of a batch share a place, and one that is not its best placed names the one that is", () => {
  const batch = { batch: "b1", plan: { model: "opus", effort: "max" } };
  const places = startPlaces(queueOf([queued("B-LOW", [LOW, MINUTE], batch), queued("B-HIGH", [HIGH, 28 * MINUTE], batch)]), NOW);
  assert.deepEqual(Object.fromEntries(places), { "B-HIGH": { place: 1, reason: "high, queued 14:42Z" }, "B-LOW": { place: 1, reason: "high, queued 14:42Z, in one batch with B-HIGH" } });
});

const APPROVED: Partial<Entry> = { ...DECISIONS_ROUND, approvedPulls: true };
/** A run stacked on `key`, which is finished and so takes no place in the order. */
const stackedOn = (key: string): Entry => queued("ABOVE", [NONE, MINUTE], { phase: "finished", outcome: { kind: "ready-pr", prs: [PULL] }, stackBase: { key, repo: "atomaut", branch: "base" } as Entry["stackBase"] });

test("HEY-679: a round starts before new work of every priority, urgent included, and the new tickets keep their order", () => {
  const tickets = [queued("LOW", [LOW, MINUTE]), queued("HIGH", [HIGH, MINUTE]), queued("AGED", [MEDIUM, DAY]), queued("URGENT", [URGENT, MINUTE]), queued("STEP", [HIGH, MINUTE], NEXT_STEP)];
  const order = ["URGENT", "STEP", "AGED", "HIGH", "LOW"];
  assert.deepEqual(startOrder(tickets), order);
  assert.deepEqual(startOrder([...tickets, queued("ROUND", [NONE, MINUTE], FEEDBACK_ROUND)]), ["ROUND", ...order]);
});

test("HEY-679: the place of every round that goes before new tickets says why, an urgent one too", () => {
  const places = startPlaces(queueOf([queued("ROUND", [LOW, MINUTE], FEEDBACK_ROUND), queued("FIRE", [URGENT, MINUTE], FEEDBACK_ROUND)]), NOW);
  assert.equal(places.get("ROUND")?.reason, "low, a feedback round, before new tickets, as its pull request is open");
  assert.equal(places.get("FIRE")?.reason, "urgent, a feedback round, before new tickets, as its pull request is open");
});

test("HEY-325: an approved round goes ahead of a new ticket of its priority that moved up by waiting", () => {
  const entries = [queued("AGED", [MEDIUM, DAY + MINUTE]), queued("ROUND", [MEDIUM, MINUTE], APPROVED)];
  assert.deepEqual(startOrder(entries), ["ROUND", "AGED"]);
  assert.deepEqual(startOrder([entries[0], queued("ROUND", [MEDIUM, MINUTE], DECISIONS_ROUND)]), ["ROUND", "AGED"], "one with no approval goes first too, as its pull request is open");
});

test("HEY-325: an approved round goes ahead of a new ticket of its priority with a run stacked on it", () => {
  const entries = [queued("BASE", [HIGH, MINUTE]), queued("ROUND", [HIGH, MINUTE], APPROVED), stackedOn("BASE")];
  assert.deepEqual(startOrder(entries), ["ROUND", "BASE"]);
});

test("HEY-325: an urgent approved round goes ahead of an urgent new ticket with a run stacked on it", () => {
  assert.deepEqual(startOrder([queued("SEAT", [URGENT, MINUTE]), queued("ROUND", [URGENT, MINUTE], APPROVED), stackedOn("SEAT")]), ["ROUND", "SEAT"]);
});

test("HEY-450: an approved round passes a new ticket of a higher priority, a blocked one of its own beside it or not", () => {
  const blocked = queued("BLOCKED", [MEDIUM, 2 * DAY], { blockers: [{ key: "HEY-1", done: false }] as unknown as Entry["blockers"] });
  assert.deepEqual(startOrder([blocked, queued("HIGH", [HIGH, MINUTE]), queued("ROUND", [MEDIUM, MINUTE], APPROVED)]), ["ROUND", "HIGH"]);
});

test("HEY-450: an approved round of no priority goes before a higher new ticket, and the finding the board queued stays last", () => {
  const entries = [queued("FINDING", [NONE, 4 * DAY]), queued("HIGH", [HIGH, MINUTE]), queued("ROUND", [NONE, MINUTE], APPROVED)];
  const queue = logEvent(queueOf(entries), "FINDING", { at: NOW, body: { kind: "queued", model: "opus", effort: "high", planFirst: false, by: "board", finding: true } });
  assert.deepEqual([...startPlaces(queue, NOW)].toSorted(([, first], [, second]) => first.place - second.place).map(([key]) => key), ["ROUND", "HIGH", "FINDING"]);
});

test("HEY-325: approved rounds that pass the same new ticket keep their order", () => {
  const entries = [queued("AGED", [LOW, DAY]), queued("FIRST", [LOW, 2 * MINUTE], APPROVED), queued("SECOND", [LOW, MINUTE], APPROVED)];
  assert.deepEqual(startOrder(entries), ["FIRST", "SECOND", "AGED"]);
});

/** The reason of the place of a round `over` describes, among the queue of HIGH and a round of MINUTE. */
const reason = (over: Partial<Entry>): string | undefined => startPlaces(queueOf([queued("ROUND", [HIGH, MINUTE], over)]), NOW).get("ROUND")?.reason;

test("HEY-325: the place of an approved round says what it is", () => {
  assert.equal(reason(APPROVED), "high, a Decisions round for an approved pull request, before new tickets, as its pull request is open");
  assert.equal(reason({ ...FEEDBACK_ROUND, approvedPulls: true }), "high, a feedback round for an approved pull request, before new tickets, as its pull request is open");
});

test("HEY-450: with a new ticket of its priority waiting on a running run's files, an approved round still starts before a higher one", () => {
  const running = queued("RUNNING", [NONE, MINUTE], { phase: "running", repos: ["atomaut"], paths: ["atomaut:src/a.ts"] });
  const held = queued("HELD", [MEDIUM, 2 * DAY], { repos: ["atomaut"], paths: ["atomaut:src/a.ts"] });
  const entries = [running, held, queued("HIGH", [HIGH, MINUTE]), queued("ROUND", [MEDIUM, MINUTE], APPROVED)];
  assert.equal(nextStarts(queueOf(entries, 2), { load: 0, cores: 4, now: NOW })[0]?.ticket.key, "ROUND");
});

test("HEY-450: an approved round passes a new batch that holds a higher priority", () => {
  const batched = (key: string, priority: number): Entry => queued(key, [priority, MINUTE], { batch: "b1", plan: { model: "opus", effort: "high" } });
  const entries = [batched("B-LOW", LOW), batched("B-HIGH", HIGH), queued("ROUND", [LOW, MINUTE], APPROVED)];
  assert.equal(nextStarts(queueOf(entries), { load: 0, cores: 4, now: NOW })[0]?.ticket.key, "ROUND");
});

test("HEY-325: a round that starts loses its approved mark", () => {
  const started = markStarting(queueOf([queued("ROUND", [HIGH, MINUTE], APPROVED)]), "ROUND", { now: NOW });
  assert.equal(started.entries[0].approvedPulls, undefined);
});
