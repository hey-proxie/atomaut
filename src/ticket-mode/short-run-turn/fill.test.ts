/** HEY-284: a short run that is due takes the next free slot before the ticket runs choose */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { createFakePublisher } from "../../plugins/fakes/publisher.ts";
import { fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { CheckRecord } from "../after-merge/checks.ts";
import { afterMergeChecksPath, saveChecks } from "../after-merge/store.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { PLANNER, standoffRun, trackerWith } from "../pool/standoff/pool-standoff-fixture.ts";
import { createKnownPool, poolWorkSettled, releasingAfter } from "../pool-settle/pool-settled-fixture.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { queueWriter } from "../queue-store/queue.ts";
import type { Fixture, FullBoardOptions, QueuedRun, Standoff } from "./fill.types.ts";

const NOW = 100_000_000;
const MINUTE = 60_000;
const WAITED = NOW - 5 * MINUTE;
const WRITER = { writer: { run: "Run the create-ticket skill for this request: {request}, in {dir}." } };
const PUBLISH = { publish: { run: "Post these pull requests: {prs}, then write {dir}/published.json", connectors: ["^mcp__slack__send$"] } };
const publisher = createFakePublisher({ connectors: PUBLISH.publish.connectors, agent: { model: "haiku", effort: "low" } });
const CHECK: CheckRecord = { id: "NBF-9#1", key: "NBF-9", url: "https://linear.app/x/NBF-9", line: "Agent: the doctor passes.", owner: "Agent", runner: "agent", listedAt: 0, state: "open" };

/** Add the new-ticket run `run`, queued at `queuedAt`, to `made`: a person's request unless it names an `agent`. */
function ask(made: Fixture, { queuedAt, ...run }: QueuedRun): void {
  made.store.set(queueWriter(made.store.get(), { request: "file it", mode: "quick", placement: "manual", form: { repo: "nbl-ui-netbox" }, ...run } as Parameters<typeof queueWriter>[1], queuedAt));
}

const changeEntry = (queue: Queue, key: string, over: Partial<Entry>): Queue => ({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, ...over } : entry)) });

/** A preflight that passes without running its command. */
const passing = async () => ({ status: 0, timedOut: false, output: "" });

/** A board of `max` slots, each taken by a ticket run, with one ticket run more that is ready, under the settings `tickets` beside its own. `free` ends the first `count` running ones. */
async function fullBoard({ max = 1, tickets = {} }: FullBoardOptions = {}) {
  const keys = Array.from({ length: max + 1 }, (_, index) => `NBF-${index + 1}`);
  const made = poolFixture({ keys, max, now: () => NOW, tickets: { ...WRITER, ...PUBLISH, ...tickets } });
  const pool = made.restart({ publisher, preflight: passing });
  await pool.tick();
  assert.equal(made.entry(keys[max]).phase, "queued", "the board is full");
  const free = (count = 1): void => {
    for (const key of keys.slice(0, count)) made.store.set(changeEntry(made.store.get(), key, { phase: "finished", workspace: undefined, pane: undefined }));
  };
  const phase = (id: string): string | undefined => made.store.get().writers?.find((run) => run.id === id)?.phase;
  return { ...made, pool, free, phase, ready: () => made.entry(keys[max]).phase };
}

test("HEY-284: on a full board with ticket runs ready, a writer that has waited 5 minutes takes the next free slot", async () => {
  const board = await fullBoard();
  ask(board, { id: "w1", queuedAt: WAITED, agent: "mcp" });
  await board.pool.tick();
  assert.equal(board.phase("w1"), "queued", "no slot is free yet");
  board.free();
  await board.pool.tick();
  assert.deepEqual([board.phase("w1"), board.ready()], ["running", "queued"]);
});

test("HEY-284: an agent's request that has waited under 5 minutes lets the ticket run go first", async () => {
  const board = await fullBoard();
  ask(board, { id: "w1", queuedAt: WAITED + 1, agent: "mcp" });
  board.free();
  await board.pool.tick();
  assert.deepEqual([board.phase("w1"), board.ready()], ["queued", "running"]);
});

test("HEY-284: a person's request takes the next free slot at once, ahead of an older agent's request", async () => {
  const board = await fullBoard();
  ask(board, { id: "agents", queuedAt: WAITED, agent: "mcp" });
  ask(board, { id: "persons", queuedAt: NOW });
  board.free();
  await board.pool.tick();
  assert.deepEqual([board.phase("persons"), board.phase("agents"), board.ready()], ["running", "queued", "queued"]);
});

test("HEY-284: a check run that has waited 5 minutes takes the next free slot", async () => {
  const board = await fullBoard();
  saveChecks(afterMergeChecksPath(board.settings.stateDir), { checks: { [CHECK.id]: CHECK } });
  ask(board, { id: "c1", queuedAt: WAITED, mode: "verify", checks: [CHECK.id] });
  board.free();
  await board.pool.tick();
  assert.deepEqual([board.phase("c1"), board.ready()], ["running", "queued"]);
});

test("HEY-284: a publish run takes the next free slot at once", async () => {
  const board = await fullBoard();
  board.store.set({ ...board.store.get(), publish: { id: "p1", keys: [], prs: [], phase: "queued", queuedAt: NOW } });
  board.free();
  await board.pool.tick();
  assert.deepEqual([board.store.get().publish?.phase, board.ready()], ["running", "queued"]);
});

test("HEY-284: the oldest due run goes first, and two free slots start two due runs", async () => {
  const one = await fullBoard();
  ask(one, { id: "newer", queuedAt: WAITED, agent: "mcp" });
  ask(one, { id: "older", queuedAt: WAITED - 1, agent: "mcp" });
  one.free();
  await one.pool.tick();
  assert.deepEqual([one.phase("older"), one.phase("newer")], ["running", "queued"]);
  const two = await fullBoard({ max: 2 });
  ask(two, { id: "w1", queuedAt: WAITED, agent: "mcp" });
  ask(two, { id: "w2", queuedAt: WAITED, agent: "mcp" });
  two.free(2);
  await two.pool.tick();
  assert.deepEqual([two.phase("w1"), two.phase("w2"), two.ready()], ["running", "running", "queued"]);
});

test("HEY-284: a due check run on a paused board does not start", async () => {
  const board = await fullBoard();
  saveChecks(afterMergeChecksPath(board.settings.stateDir), { checks: { [CHECK.id]: CHECK } });
  ask(board, { id: "c1", queuedAt: WAITED, mode: "verify", checks: [CHECK.id] });
  board.free();
  board.store.set({ ...board.store.get(), paused: true });
  await board.pool.tick();
  assert.deepEqual([board.phase("c1"), board.ready()], ["queued", "queued"]);
});

/** A host with 8 GB free, busy so that nothing starts as the idle board's one, where a new-ticket run has taken 100 GB before. */
const NO_ROOM_FOR_A_WRITER = { sample: hostSample({ at: 0, availableBytes: 8 * GB + FLOOR }), state: { state: "busy", why: "load", quiet: 0 }, ledger: [{ id: "l", unit: null, name: "shell", jobs: 0, memoryBytes: 0, pid: 1, at: 0, baselineBytes: 0 }],
  peaks: { "run:writer": [{ memoryBytes: 100 * GB, cores: 1, at: 0 }] } } as unknown as HostView;

test("HEY-284: a due run that does not fit the host lets a ticket run start, and keeps its reason", async () => {
  const board = await fullBoard();
  ask(board, { id: "w1", queuedAt: WAITED, agent: "mcp" });
  board.free();
  const pool = board.restart({ hostView: () => NO_ROOM_FOR_A_WRITER });
  await pool.tick();
  assert.deepEqual([board.phase("w1"), board.ready()], ["queued", "running"]);
  assert.deepEqual(pool.heldForFit().map(({ run }) => run), ["the writer run w1"]);
});

testEach("HEY-284: a due run does not start on a board that starts nothing", [
  { name: "a stopping instance", stop: (board: Awaited<ReturnType<typeof fullBoard>>) => board.pool.endStarts() },
  { name: "a draining board", stop: () => {} },
], async ({ name, stop }) => {
  const board = await fullBoard();
  ask(board, { id: "w1", queuedAt: WAITED, agent: "mcp" });
  board.free();
  const drain = { read: () => ({ kind: "draining" as const, record: { target: "v9.0.0", since: new Date(0).toISOString(), deadline: new Date(1e12).toISOString(), stopped: [] } }), write: () => {} };
  const pool = name === "a draining board" ? board.restart({ drain }) : board.pool;
  stop(board);
  await pool.tick();
  assert.deepEqual([board.phase("w1"), board.ready()], ["queued", "queued"]);
});

test("HEY-284: a due run does not take the slot kept for an urgent run that was just planned", async () => {
  const made = poolFixture({ keys: ["NBF-1"], max: 1, now: () => NOW, tickets: WRITER });
  const planned = changeEntry(made.store.get(), "NBF-1", { planned: true, ticket: fakeTicket("NBF-1", { priority: 1 }) });
  made.store.set({ ...planned, runLog: { "NBF-1": [{ kind: "planned", at: NOW - 1 }] } } as unknown as Queue);
  ask(made, { id: "w1", queuedAt: WAITED, agent: "mcp" });
  const read = Promise.withResolvers<never>();
  const pool = createKnownPool(made.store, made.deps({ source: { ...made.deps({}).source, blockers: () => read.promise } }));
  await releasingAfter(() => read.reject(new Error("the test is over")), async () => {
    await pool.tick();
    assert.equal(made.store.get().writers?.[0].phase, "queued");
  });
});

/**
 * A stand-off whose deciding round is queued, `waited` ms ago, on a board of one slot that a higher-priority ticket run, ready to start, would take otherwise; then one pass under `load`, the queue as `change` leaves it and, with
 * `preflightFails`, a preflight that fails. The pool that queued the round shares the queue, so its woken pass ends before the board is set up.
 */
async function decidingRound({ load = 1, change = (queue) => queue, preflightFails = false, waited = 5 * MINUTE }: Standoff = {}) {
  const run = await standoffRun({ tickets: { ...PLANNER, ...(preflightFails && { preflight: [{ name: "login", run: "check-login", timeoutSeconds: 30 }] }) }, tracker: trackerWith("x"), plan: "# Plan\n\n- The bundle stays under 200 KB.\n" });
  const { fixture } = run;
  await run.startRereview("Plan cannot be met: the plan's own 200 KB limit is below the entry point's 300 KB.");
  fixture.store.set({ ...fixture.store.get(), paused: true });
  await run.refuseRereview();
  await run.pool.watchFeedback();
  await poolWorkSettled();
  const queued = run.entry();
  assert.deepEqual([queued.phase, queued.standoff?.stage], ["queued", "planner"]);
  const queuedAt = Date.now() - waited;
  const ready: Entry = { ticket: fakeTicket("NBF-2", { priority: 1 }) as Entry["ticket"], repos: [], model: "sonnet", effort: "high", phase: "queued", queuedAt, paths: [], stepPaths: {} };
  fixture.store.set(change({ ...fixture.store.get(), paused: false, max: 1, entries: [{ ...queued, queuedAt }, ready] }));
  let asked = 0;
  const failing = async () => { asked += 1; return { status: 1, timedOut: false, output: "EXPIRED" }; };
  const pool = fixture.restart({ now: () => Date.now(), load: () => ({ load, cores: 16 }), ...(preflightFails && { preflight: failing }) });
  await pool.tick();
  const phase = (key: string): string | undefined => fixture.store.get().entries.find((entry) => entry.ticket.key === key)?.phase;
  return { decider: phase("NBF-1"), other: phase("NBF-2"), starts: fixture.herdr.calls.filter((arguments_) => arguments_.includes("create")).length, asked, pool, marked: (key: string): true | undefined => fixture.store.get().entries.find((entry) => entry.ticket.key === key)?.aboveLimit };
}

test("HEY-284: a stand-off's deciding round that has waited 5 minutes takes the next free slot, with the load past the cores", async () => {
  const { decider, other } = await decidingRound({ load: 40 });
  assert.deepEqual([decider, other], ["running", "queued"]);
});

test("HEY-284: a higher-priority ticket run that is ready does not go before a due deciding round, and one pass starts neither twice", async () => {
  const { decider, other, starts } = await decidingRound();
  assert.deepEqual([decider, other, starts], ["running", "queued", 1]);
});

test("HEY-679: a new-ticket request that has waited 5 minutes takes the place that comes free beside a run above the limit", async () => {
  const board = await fullBoard();
  ask(board, { id: "w1", queuedAt: WAITED, agent: "mcp" });
  board.store.set(changeEntry(board.store.get(), "NBF-1", { aboveLimit: true }));
  await board.pool.tick();
  assert.equal(board.phase("w1"), "running");
});

test("HEY-679: a new-ticket request that is not due does not take that place", async () => {
  const board = await fullBoard();
  ask(board, { id: "w1", queuedAt: NOW, agent: "mcp" });
  board.store.set(changeEntry(board.store.get(), "NBF-1", { aboveLimit: true }));
  await board.pool.tick();
  assert.equal(board.phase("w1"), "queued");
});

test("HEY-679: a deciding round that once ran above the limit starts in a free place with no such mark", async () => {
  const { marked } = await decidingRound({ change: (queue) => changeEntry(queue, "NBF-1", { aboveLimit: true }) });
  assert.equal(marked("NBF-1"), undefined);
});

test("HEY-284: a deciding round that is not due keeps its place among the ticket runs: before a new urgent ticket (HEY-679), and held by a load past the cores", async () => {
  const { decider, other } = await decidingRound({ waited: MINUTE });
  assert.deepEqual([decider, other], ["running", "queued"]);
  const loaded = await decidingRound({ waited: MINUTE, load: 40 });
  assert.deepEqual([loaded.decider, loaded.other], ["queued", "queued"]);
});

testEach("HEY-284: a due deciding round is held by what holds it", [
  { name: "a paused board", given: { change: (queue: Queue) => ({ ...queue, paused: true }) }, other: "queued" },
  { name: "a held repository", given: { change: (queue: Queue) => ({ ...changeEntry(queue, "NBF-1", { plannedRepo: "nbl-ui-netbox" }), repoHolds: { "nbl-ui-netbox": { kind: "push" as const, reason: "refused", since: 0 } } }) }, other: "running" },
  { name: "a failing preflight", given: { preflightFails: true }, other: "queued" },
], async ({ given, other }) => {
  const read = await decidingRound(given);
  assert.deepEqual([read.decider, read.other], ["queued", other]);
});

/** `queue` with no place for anything: a run that started above a limit of none holds the one extra place, and another the place that leaves a person (HEY-679). */
const withNoPlaceLeft = (queue: Queue): Queue => {
  const held = { ...queue.entries[1], phase: "starting" as const };
  return { ...queue, max: 0, entries: [...queue.entries, { ...held, ticket: fakeTicket("NBF-3") as Entry["ticket"], aboveLimit: true }, { ...held, ticket: fakeTicket("NBF-4") as Entry["ticket"] }] };
};

test("HEY-284: a due deciding round on a board with no free slot asks no preflight, since it could not start", async () => {
  const { decider, asked } = await decidingRound({ change: withNoPlaceLeft, preflightFails: true });
  assert.deepEqual([decider, asked], ["queued", 0]);
});

test("HEY-284: a person's request made while a pass runs takes the slot left before an agent's run that is not due", async () => {
  const board = await fullBoard({ max: 2, tickets: { preflight: [{ name: "login", run: "check-login", timeoutSeconds: 30 }] } });
  ask(board, { id: "agents", queuedAt: NOW, agent: "mcp" });
  board.free(2);
  const preflight = async () => {
    ask(board, { id: "persons", queuedAt: NOW });
    return { status: 0, timedOut: false, output: "" };
  };
  await board.restart({ publisher, preflight }).tick();
  assert.deepEqual([board.ready(), board.phase("persons"), board.phase("agents")], ["running", "running", "queued"]);
});
