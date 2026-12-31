/**
 * A tracker's reading takes a turn of the event loop, as its answer does, so the pass that starts it is over before the reading ends. A Retry is offered once the parked round's workspace is closed.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { releasedNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { waitCycles } from "../../board-view/waits/wait-cycles.ts";
import { refusingWrite } from "../../missing-tickets/refusing-fixture.ts";
import { poolWorkSettled, untilOnly } from "../../pool-settle/pool-settled-fixture.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import { unpark } from "../../queue/queue-transitions.ts";
import { CYCLE_DECISION_FILE, CYCLE_PLANNER_FILE } from "../../round-limits/cycle-files.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { herdrName } from "../pool.ts";
import { poolFixture } from "../pool-fixture.ts";
import { PLANNER } from "../standoff/pool-standoff-fixture.ts";
import type { BlockersOptions, IncidentOptions, ToldCycles } from "./pool-wait-cycles.types.ts";

const WAITER = "NBF-1";
const BLOCKER = "NBF-2";
const FILES = ["lab:middleware/runtime/main.py", "lab:middleware/pyproject.toml", "lab:middleware/src/", "lab:middleware-spike.yml"];
const flush = () => poolWorkSettled();
const T0 = Date.UTC(2026, 9, 25, 12, 3, 0);
const WAITS_ON_BLOCKER = { kind: "working", reason: "step 2 needs NBF-2's step 3", waitingOn: [{ ticket: BLOCKER, until: "done" }] };

/**
 * The pool over a tracker that holds both tickets, with NBF-1 running on `paths` and NBF-2 held behind them (or behind the slots `max` leaves, when they share none). A run the pass starts is listed working, as its agent is: the passes a start wakes would otherwise read it as gone from herdr.
 * @param options what the pool is built over
 * @param options.paths the files NBF-1 runs on
 * @param options.max the most runs the pool starts at once
 * @param options.source the tracker the pool reads
 * @param options.settle what a pass waits for, for a test that holds work open
 */
async function incident({ paths = FILES, max = 3, source = createFakeTracker([fakeTicket(WAITER), fakeTicket(BLOCKER)]), settle = flush }: IncidentOptions = {}) {
  let clock = T0;
  const made = poolFixture({ keys: [WAITER, BLOCKER], now: () => clock, source, max });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, paths })) });
  await made.pool.tick();
  made.status.set(herdrName(WAITER), "working");
  await made.pool.tick();
  const pass = async () => {
    clock += 60_000;
    for (const entry of made.store.get().entries) if (!made.status.has(herdrName(entry.ticket.key))) made.status.set(herdrName(entry.ticket.key), "working");
    await made.pool.tick();
    await settle(made.pool);
  };
  const write = async (key: string, outcome: Record<string, unknown>) => {
    const file = join(ticketDirectory(made.settings, key), "outcome.json");
    writeFileSync(file, JSON.stringify(outcome));
    utimesSync(file, new Date(clock), new Date(clock));
    made.status.set(herdrName(key), "idle");
    await pass();
  };
  const starts = (key: string) => made.herdr.calls.filter((arguments_) => arguments_.includes("agent") && arguments_.includes("start") && arguments_.includes(herdrName(key)));
  const told = () => JSON.parse(readFileSync(join(made.settings.stateDir, "tickets", "wait-cycles.json"), "utf8")).told as ToldCycles;
  return { ...made, source, write, pass, starts, told };
}

test("A11-272: the deadlock reproduced: both tickets move on the first tick after the wait is written, with no reading of the wait yet", async () => {
  const run = await incident();
  assert.deepEqual([run.entry(WAITER).phase, runStatus(run.entry(BLOCKER), run.store.get().entries)], ["running", "blocked"], "NBF-2 is held behind the files NBF-1 holds");
  await run.write(WAITER, WAITS_ON_BLOCKER);
  const waiter = run.entry(WAITER);
  assert.equal(waiter.phase, "queued", "the run let go on the tick: it was in a cycle, so the wait's reading was not needed");
  assert.deepEqual(waiter.stoppedForBlocker?.keys, [BLOCKER]);
  assert.equal(waiter.session, `session-${herdrName(WAITER)}`, "it keeps its own Claude session");
  const listed = await run.source.blockers([WAITER]);
  assert.deepEqual(listed.get(WAITER)?.map(({ key }) => key), [BLOCKER], "the tracker records NBF-2 as blocking NBF-1");
  assert.ok(["starting", "running"].includes(run.entry(BLOCKER).phase), "NBF-2 starts on the files NBF-1 held");
  assert.equal(run.starts(BLOCKER).length, 1);
  assert.deepEqual(waitCycles(run.store.get().entries), [], "no cycle survives");
});

test("A11-272: the chairman's session hears once: one comment on the smallest key, across later ticks, saying what the board did", async () => {
  const run = await incident();
  await run.write(WAITER, WAITS_ON_BLOCKER);
  assert.equal(run.source.comments.length, 1);
  const [{ key, text }] = run.source.comments;
  assert.equal(key, WAITER);
  assert.match(text, /Wait cycle NBF-1 → NBF-2 → NBF-1/);
  assert.match(text, /NBF-2 is held behind NBF-1's files/);
  assert.match(text, /NBF-1's worker waits on NBF-2/);
  assert.match(text, /released NBF-1's run and queued it behind NBF-2; it resumes its own session once that ticket is done/);
  await run.pass();
  await run.pass();
  assert.equal(run.source.comments.length, 1, "not again on later ticks");
});

test("A11-272: when the ticket it waited on is done, the released run starts again and resumes its own session", async () => {
  const run = await incident();
  await run.write(WAITER, WAITS_ON_BLOCKER);
  mkdirSync(join(run.root, "transcripts", "p"), { recursive: true });
  writeFileSync(join(run.root, "transcripts", "p", `session-${herdrName(WAITER)}.jsonl`), "{}\n");
  run.status.set(herdrName(BLOCKER), "working");
  await run.pass();
  await run.write(BLOCKER, { kind: "done", reason: "built it", evidence: ["the test passes"] });
  await run.pool.refreshTracker();
  await run.pass();
  const resumed = present(run.starts(WAITER).at(-1), "the last start of the waiting worker");
  assert.ok(resumed.includes("--resume") && resumed.includes(`session-${herdrName(WAITER)}`));
  assert.equal(run.entry(WAITER).stoppedForBlocker, undefined);
});

test("A11-272: a wait on a ticket that is in no cycle is still let go only once its first reading finds the ticket not done", async () => {
  const source = createFakeTracker([fakeTicket(WAITER), fakeTicket(BLOCKER)]);
  const stateTypes = source.stateTypes;
  const reading: PromiseWithResolvers<void> = Promise.withResolvers();
  source.stateTypes = async (keys) => { await reading.promise; return stateTypes(keys); };
  const run = await incident({ paths: [], max: 1, source, settle: (pool) => untilOnly(pool, "the read of its declared wait") });
  assert.equal(run.entry(BLOCKER).phase, "queued", "held for the one slot, and on no file");
  await run.write(WAITER, WAITS_ON_BLOCKER);
  assert.ok(run.pool.workNames().includes("NBF-1: the read of its declared wait"), run.pool.workNames().join("; "));
  assert.equal(run.entry(WAITER).phase, "running", "no cycle: the first tick only starts the reading");
  assert.equal(run.source.comments.length, 0, "and the chairman is told nothing");
  reading.resolve();
  await flush();
  await run.pass();
  assert.equal(run.entry(WAITER).phase, "queued", "the reading found NBF-2 not done");
});

test("A11-272: a workspace herdr will not close is retried on the next tick, and the cycle is told after it is closed", async () => {
  const run = await incident();
  run.herdr.closing.refusal = "the pane is busy";
  await run.write(WAITER, WAITS_ON_BLOCKER);
  assert.equal(run.entry(WAITER).phase, "running");
  assert.equal(run.source.comments.length, 0, "nothing is said while the board has more to do");
  run.herdr.closing.refusal = null;
  await run.pass();
  assert.equal(run.entry(WAITER).phase, "queued");
  assert.equal(run.source.comments.length, 1);
});

test("A11-272: a comment the tracker refuses is tried again on a later tick, even after the cycle has cleared, and not on every pass", async () => {
  const run = await incident();
  const post = run.source.comment;
  let isRefuse = true;
  let asked = 0;
  run.source.comment = async (key, body) => { asked += 1; if (isRefuse) throw new Error("rate limited"); return post(key, body); };
  await run.write(WAITER, WAITS_ON_BLOCKER);
  assert.deepEqual([run.source.comments.length, asked], [0, 1]);
  assert.equal(run.entry(WAITER).phase, "queued", "the cycle is broken whether or not the tracker takes the comment");
  await run.pool.tick();
  await run.pool.tick();
  assert.equal(asked, 1, "not again within the minute");
  isRefuse = false;
  await run.pass();
  await run.pass();
  assert.deepEqual([run.source.comments.length, asked], [1, 2], "posted once the tracker takes it, and once");
});

test("A11-272: a run let go before its first reading is queued behind every ticket its wait names, not only the one in the cycle", async () => {
  const source = createFakeTracker([fakeTicket(WAITER), fakeTicket(BLOCKER), fakeTicket("NBF-9")]);
  const run = await incident({ source });
  await run.write(WAITER, { ...WAITS_ON_BLOCKER, waitingOn: [{ ticket: BLOCKER, until: "done" }, { ticket: "NBF-9", until: "done" }] });
  assert.deepEqual(run.entry(WAITER).stoppedForBlocker?.keys, [BLOCKER, "NBF-9"]);
  const listed = await source.blockers([WAITER]);
  assert.deepEqual(listed.get(WAITER)?.map(({ key }) => key).toSorted((a, b) => (a < b ? -1 : Number(a > b))), [BLOCKER, "NBF-9"]);
});

test("A11-272: on a machine with no planner, a cycle of blockers alone stays queued, is named once as one a person must break, and is told again when it clears and forms again", async () => {
  const run = blockersOnly();
  run.blockEachOther();
  await run.pool.tick();
  await run.pool.tick();
  assert.deepEqual([run.entry(WAITER).phase, run.entry(BLOCKER).phase], ["queued", "queued"], "nothing is changed");
  assert.equal(run.source.comments.length, 1);
  assert.equal(run.source.comments[0].key, WAITER);
  assert.match(run.source.comments[0].text, /a person must remove one blocker relation in the tracker \(NBF-2 blocks NBF-1; NBF-1 blocks NBF-2\)/);
  assert.deepEqual(Object.keys(run.told()), ["NBF-1,NBF-2"]);
  await run.restart({}).tick();
  assert.equal(run.source.comments.length, 1, "a pool that reads the record from disk does not tell a cycle that is still there again");
  run.clearBlockers();
  await run.pool.tick();
  assert.deepEqual(Object.keys(run.told()), [], "the record forgets a cycle that is gone");
  run.blockEachOther();
  await run.pool.tick();
  assert.equal(run.source.comments.length, 2, "told again");
});

/**
 * The pool finds the cycle and starts the planner's round on NBF-1, whose agent herdr then lists as working.
 * @param run the pool over blockers alone, as blockersOnly makes it
 */
async function roundStarted(run: ReturnType<typeof blockersOnly>): Promise<void> {
  run.blockEachOther();
  await run.pool.tick();
  await flush();
  run.status.set(herdrName(WAITER), "working");
}

/**
 * A blocker ticket, not started, as the tracker lists it.
 * @param key the ticket's key
 */
const unstartedBlocker = (key: string) => [{ key, state: "unstarted", status: "Todo", pulls: {} }];

/**
 * A blocker ticket, started, as the tracker lists it.
 * @param key the ticket's key
 */
const startedBlocker = (key: string) => [{ key, state: "started", status: "In Progress", pulls: {} }];

/**
 * Two queued tickets that each block the other in the tracker: a cycle of blockers alone, which the board has nothing live to release in. `max: 0` keeps the pool from starting anything; with no `tickets` the machine has no
 * planner, so a person must break the cycle.
 * @param options what the pool is built with
 * @param options.max the most runs the pool starts at once
 * @param options.tickets the planner's tickets, if the machine has a planner
 */
function blockersOnly({ max = 0, tickets = {} }: BlockersOptions = {}) {
  const source = createFakeTracker([fakeTicket(WAITER), fakeTicket(BLOCKER)]);
  const made = poolFixture({ keys: [WAITER, BLOCKER], source, max, tickets });
  const readBlockers = (blockersOf: (key: string) => ReturnType<typeof unstartedBlocker>) => made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, blockersReadAt: 100, blockers: blockersOf(entry.ticket.key) })) });
  const blockEachOther = () => readBlockers((key) => unstartedBlocker(key === WAITER ? BLOCKER : WAITER));
  const clearBlockers = () => readBlockers(() => []);
  const told = () => JSON.parse(readFileSync(join(made.settings.stateDir, "tickets", "wait-cycles.json"), "utf8")).told as Record<string, unknown>;
  return { ...made, source, blockEachOther, clearBlockers, told };
}

/**
 * The planner's round on NBF-1 ends `planned`, having written `decision` beside its outcome.
 * @param run the pool over blockers alone, as blockersOnly makes it
 * @param decision the decision the planner wrote
 */
async function plannerDecides(run: ReturnType<typeof blockersOnly>, decision: object): Promise<void> {
  const directory = ticketDirectory(run.settings, WAITER);
  writeFileSync(join(directory, CYCLE_DECISION_FILE), JSON.stringify(decision));
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  run.status.set(herdrName(WAITER), "idle");
  await run.pool.tick();
  await flush();
}

test("A11-497: a named cycle is broken: a cycle of blockers alone goes to a planner round on its smallest key, and the run it names starts once the planner breaks one relation", async () => {
  const run = blockersOnly({ max: 1, tickets: PLANNER });
  await roundStarted(run);
  assert.equal(run.source.comments.length, 1);
  assert.match(run.source.comments[0].text, /The board asked the planner to break it: a planner round on NBF-1 names the one blocker relation the board stops waiting on/);
  assert.doesNotMatch(run.source.comments[0].text, /a person must/);
  const round = run.entry(WAITER);
  assert.deepEqual([round.cycleRound?.edges, ["starting", "running"].includes(round.phase)], [[{ from: WAITER, to: BLOCKER }, { from: BLOCKER, to: WAITER }], true], "the planner's round is under way on the smallest key");
  const directory = ticketDirectory(run.settings, WAITER);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  for (const named of ["wait-cycle round (planner)", "NBF-2 blocks NBF-1", "NBF-1 blocks NBF-2", CYCLE_DECISION_FILE, "`contradicts`"]) assert.ok(brief.includes(named), `the planner is told: ${named}`);
  const planned = readFileSync(join(directory, CYCLE_PLANNER_FILE), "utf8");
  assert.deepEqual(JSON.parse(planned).edges, round.cycleRound?.edges, "its Stop is held to a decision on one of the cycle's relations");
  await run.pool.tick();
  assert.equal(run.source.comments.length, 1, "the cycle is asked about once");
  await plannerDecides(run, { from: BLOCKER, blocker: WAITER, reason: "NBF-2's step 1 needs nothing of NBF-1" });
  const freed = run.entry(BLOCKER);
  assert.deepEqual(freed.brokenBlockers?.map(({ key, reason }) => [key, reason]), [[WAITER, "NBF-2's step 1 needs nothing of NBF-1"]]);
  assert.equal(releasedNote({ ...freed, phase: "queued" }), "Not waiting on NBF-1: the planner broke a wait cycle here (NBF-2's step 1 needs nothing of NBF-1)");
  assert.deepEqual(waitCycles(run.store.get().entries), [], "no cycle survives the break");
  assert.equal(run.entry(WAITER).cycleRound, undefined, "the seat is the run it was again");
  assert.match(run.source.comments[1]?.text ?? "", /The planner broke this wait cycle: the board no longer waits on NBF-1 for NBF-2 \(NBF-2's step 1 needs nothing of NBF-1\)/);
  run.status.set(herdrName(BLOCKER), "working");
  await run.pool.tick();
  await flush();
  assert.ok(["starting", "running"].includes(run.entry(BLOCKER).phase), "the run the planner named starts");
  assert.equal(run.entry(WAITER).phase, "queued", "and the seat still waits on it");
});

test("A11-497: a planner round that names no relation of the cycle ends as a failure with its reason, and a Retry gives back the run it replaced", async () => {
  const run = blockersOnly({ max: 1, tickets: PLANNER });
  await roundStarted(run);
  await plannerDecides(run, { from: BLOCKER, blocker: "NBF-9", reason: "not in the cycle" });
  const ended = run.entry(WAITER);
  assert.equal(ended.outcome?.kind, "needs-human");
  assert.match(ended.outcome?.kind === "needs-human" ? ended.outcome.reason : "", /the planner's round for a wait cycle: .* names NBF-9 blocking NBF-2, which is not a blocker relation of the cycle/);
  assert.equal(run.entry(BLOCKER).brokenBlockers, undefined, "nothing is broken");
  const closed = unpark(run.store.get(), WAITER);
  const retried = retry(closed, WAITER, { now: 200 });
  const back = retried.entries.find(({ ticket }) => ticket.key === WAITER);
  assert.deepEqual([back?.phase, back?.cycleRound, back?.blockers?.map(({ key }) => key)], ["queued", undefined, [BLOCKER]], "the queued run it replaced, with its blockers");
});

test("A11-272: a tracker with no comment gets the board's log line only, and the cycle is marked told", async () => {
  const fake = createFakeTracker([fakeTicket(WAITER), fakeTicket(BLOCKER)]);
  const source = withoutKeys(fake, "comment");
  const made = poolFixture({ keys: [WAITER, BLOCKER], source, max: 0 });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, blockersReadAt: 100, blockers: [{ key: entry.ticket.key === WAITER ? BLOCKER : WAITER, state: "unstarted", status: "Todo", pulls: {} }] })) });
  await made.pool.tick();
  const ledger = JSON.parse(readFileSync(join(made.settings.stateDir, "tickets", "wait-cycles.json"), "utf8"));
  assert.deepEqual(Object.keys(ledger.told), ["NBF-1,NBF-2"]);
  assert.equal(fake.comments.length, 0);
});

/**
 * A11-298, the 2026-10-25 board: NBF-1 (A11-229) queued on files, NBF-2 (A11-231) blocked by NBF-1, and NBF-3 (A11-232) a queued review round on pull request #18, which holds #18's files and was queued behind NBF-2
 * by its worker's own wait.
 */
function roundCycle() {
  const url = "https://github.com/a11ign/lab/pull/18";
  const source = createFakeTracker([fakeTicket("NBF-1"), fakeTicket("NBF-2"), fakeTicket("NBF-3")]);
  const made = poolFixture({ keys: ["NBF-1", "NBF-2", "NBF-3"], source, max: 3 });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => {
    if (entry.ticket.key === "NBF-1") return { ...entry, paths: FILES, blockersReadAt: 100, blockers: [] };
    if (entry.ticket.key === "NBF-2") return { ...entry, paths: [], blockersReadAt: 100, blockers: startedBlocker("NBF-1") };
    return { ...entry, paths: [], review: [{ repo: "lab", url }], pullFiles: { [url]: ["middleware/pyproject.toml"] }, stoppedForBlocker: { at: T0, keys: ["NBF-2"], others: [] }, blockersReadAt: 100, blockers: [] };
  }) });
  return { ...made, source };
}

test("A11-298: the cycle 229 → (overlap) 232 → (blocker) 231 → (blocker) 229 is told once, and broken: the round's hold is lifted and 229 starts", async () => {
  const run = roundCycle();
  await run.pool.tick();
  assert.ok(["starting", "running"].includes(run.entry("NBF-1").phase), "NBF-1 starts on the files the round holds, because the round waits on it through NBF-2");
  assert.equal(run.entry("NBF-2").phase, "queued", "and NBF-2 stays behind NBF-1");
  assert.equal(run.source.comments.length, 1);
  const [{ key, text }] = run.source.comments;
  assert.equal(key, "NBF-1");
  assert.match(text, /Wait cycle NBF-1 → NBF-3 → NBF-2 → NBF-1: NBF-1 is held behind NBF-3's files; NBF-3 is blocked by NBF-2; NBF-2 is blocked by NBF-1\./);
  assert.match(text, /The board lifts NBF-3's hold on NBF-1/);
  assert.doesNotMatch(text, /a person must/, "nothing is left for the chairman's session to do");
  await run.pool.tick();
  await run.pool.tick();
  assert.equal(run.source.comments.length, 1, "not again on later ticks");
});

test("HEY-272: the comment on a wait cycle of a ticket the tracker does not have is tried three times, and then no more", async () => {
  const gone = refusingWrite();
  const source = createFakeTracker([fakeTicket(WAITER), fakeTicket(BLOCKER)]);
  source.comment = gone.write;
  const run = await incident({ source });
  await run.write(WAITER, WAITS_ON_BLOCKER);
  for (let at = 0; at < 20; at += 1) await run.pass();
  assert.equal(gone.calls.length, 3);
});
