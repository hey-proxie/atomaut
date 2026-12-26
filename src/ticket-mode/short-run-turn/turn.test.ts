// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the queue is made in memory
/** HEY-284: the order the queued short runs are offered a slot, who is taken for a person, what holds each, and how the queue serves them */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Entry, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { queueView } from "../queue-view/queue-view.ts";
import { startPlaces } from "../start-order/start-place.ts";
import { DUE_AFTER_MS, shortRunTurns } from "./turn.ts";

const NOW = 100_000_000;
const MINUTE = 60_000;

const writer = (id: string, ago: number, over: Partial<WriterRun> = {}): WriterRun =>
  ({ id, request: "r", mode: "quick", placement: "auto", form: {}, phase: "queued", queuedAt: NOW - ago, tickets: [], ...over });

const queueOf = (writers: readonly WriterRun[], over: Partial<Queue> = {}): Queue => ({ entries: [], max: 3, paused: false, writers, ...over });

const deciding = (ago: number): Entry =>
  ({ ticket: { key: "HEY-290" }, repos: [], phase: "queued", queuedAt: NOW - ago, review: [], standoff: { stage: "planner" }, blockers: [], blockersReadAt: NOW, paths: [] }) as unknown as Entry;

test("HEY-284: a person's requests go first, then the runs that have waited 5 minutes, then the rest, each oldest first", () => {
  const queue = queueOf([writer("fresh", MINUTE, { agent: "mcp" }), writer("waited", DUE_AFTER_MS, { agent: "mcp" }), writer("person", 0), writer("older", 6 * MINUTE, { mode: "verify", checks: ["HEY-279#1"] })]);
  assert.deepEqual(shortRunTurns(queue, NOW).map(({ id, due }) => [id, due]), [["person", true], ["older", true], ["waited", true], ["fresh", false]]);
});

testEach("HEY-284: who asked for a new-ticket or check run", [
  { name: "a quick request from the form", over: {}, by: "person" },
  { name: "a Grill, whatever else it carries", over: { mode: "grill" as const, ticket: "HEY-1" }, by: "person" },
  { name: "an agent's request", over: { agent: "HEY-279" }, by: "HEY-279" },
  { name: "the dependency sweep's request", over: { team: "HEY" }, by: "board" },
  { name: "the board's retry of a failed request", over: { retryOf: { id: "w0", failure: "x" } }, by: "board" },
  { name: "a check run", over: { mode: "verify" as const, checks: ["HEY-279#1"] }, by: "board" },
], ({ over, by }) => {
  const turns = shortRunTurns(queueOf([writer("w1", 0, over)]), NOW);
  assert.equal(turns[0].by, by);
});

test("HEY-284: each run is named as the host read names it, with the ticket it is for", () => {
  const queue = queueOf([writer("w1", 3, { agent: "HEY-279" }), writer("c1", 2, { mode: "verify", checks: ["HEY-278#2"] })], { entries: [deciding(1)], publish: { id: "p1", keys: [], prs: [], phase: "queued", queuedAt: NOW - 4 } });
  assert.deepEqual(shortRunTurns(queue, NOW).map(({ name, key }) => [name, key]), [
    ["the publish run", undefined], ["the writer run w1", "HEY-279"], ["the verifier run c1", "HEY-278"], ["the deciding agent's round of HEY-290", "HEY-290"],
  ]);
});

testEach("HEY-284: a held run is never due, and says what holds it", [
  { name: "a paused board", over: { paused: true }, hold: "the board is paused" },
  { name: "a spent allowance", over: { allowance: { text: "spent", until: NOW + MINUTE } }, hold: `the Claude allowance is spent until ${new Date(NOW + MINUTE).toISOString()}` },
  { name: "an expired login", over: { claudeLogin: { since: 0, via: "check" as const, host: "agents" } }, hold: "the Claude login on agents expired: run `claude auth login` on agents" },
], ({ over, hold }) => {
  const queue = queueOf([writer("check", DUE_AFTER_MS, { mode: "verify", checks: ["HEY-1#1"] }), writer("person", DUE_AFTER_MS)], { ...over, entries: [deciding(DUE_AFTER_MS)] });
  const held = shortRunTurns(queue, NOW).map((run) => [run.id, run.hold, run.due]);
  assert.deepEqual(held, [["person", null, true], ["check", hold, false], ["HEY-290", hold, false]]);
});

test("HEY-284: a deciding round held for its own reason says it in its card's words", () => {
  const waiting = { ...deciding(DUE_AFTER_MS), sessionWait: "Waits: an agent still works in its session", fitWait: { wait: "waits for memory", brief: "needs 1.5 GB" } };
  assert.deepEqual(shortRunTurns(queueOf([], { entries: [waiting] }), NOW).map(({ hold, due }) => [hold, due]), [["Waits: an agent still works in its session", false]]);
});

test("HEY-284: a worker's round of a stand-off is no short run", () => {
  const round = { ...deciding(DUE_AFTER_MS), standoff: { stage: "worker" } } as unknown as Entry;
  assert.deepEqual(shortRunTurns(queueOf([], { entries: [round] }), NOW), []);
});

/** What the board shows for a deciding run `ago` old: its writers, the runs served, and the place of its first entry. */
const places = (ago: number) => {
  const entry = { ...deciding(ago), ticket: { key: "HEY-290", title: "t", url: "u", branch: "b", labels: [] } } as unknown as Entry;
  const queue = queueOf([writer("c1", MINUTE, { mode: "verify", checks: ["HEY-279#1"] })], { entries: [entry] });
  const view = queueView({ store: { get: () => queue }, pool: {}, now: () => NOW, update: () => ({ version: null, note: null, next: null }), settings: { ciBudgetMinutes: 0, stateDir: temporaryDirectory("short-run-view-") } } as unknown as Parameters<typeof queueView>[0]);
  return { writers: view.writers, served: view.shortRuns.map(({ id }) => id), place: view.entries[0].startPlace };
};

test("HEY-284: the queue serves a queued check run in shortRuns and not in writers, and gives a due deciding round no place among the ticket runs", () => {
  const due = places(DUE_AFTER_MS);
  assert.deepEqual([due.writers, due.served, due.place], [[], ["HEY-290", "c1"], undefined]);
  assert.equal(places(0).place?.place, 1, "one that is not due keeps its place");
});

test("HEY-284: a ticket run's place counts after the due short runs, and a due deciding round has none", () => {
  const ready = { ticket: { key: "HEY-1", priority: 1 }, repos: [], phase: "queued", queuedAt: NOW, blockers: [], blockersReadAt: NOW, paths: [] } as unknown as Entry;
  const places = startPlaces(queueOf([writer("person", 0)], { entries: [deciding(DUE_AFTER_MS), ready] }), NOW);
  assert.deepEqual([places.get("HEY-290"), places.get("HEY-1")?.place], [undefined, 3]);
});
