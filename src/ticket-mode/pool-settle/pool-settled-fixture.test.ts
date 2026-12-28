/** HEY-537: a pool test's folder is removed only after the work the pool started and does not wait for has ended. Each case holds that work open through a dependency of the real pool. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { poolWorkSettled, releasingAfter } from "./pool-settled-fixture.ts";
import type { Gate, GateState, Held, Left, WhileHeld } from "./pool-settled-fixture.types.ts";

const PR = "https://github.com/a11ign/agent-org/pull/244";
const NAME = herdrName("NBF-1");

const nothing = (): void => {};

/** A gate a test shuts on one call: the call is made once the test opens it, after `state.after`. */
function hold(): Gate {
  const opened: PromiseWithResolvers<void> = Promise.withResolvers();
  const reached: PromiseWithResolvers<void> = Promise.withResolvers();
  const finished: PromiseWithResolvers<void> = Promise.withResolvers();
  const state: GateState = { isShut: false, after: nothing };
  const through = async <T>(call: WhileHeld<T>): Promise<T> => {
    if (!state.isShut) return await call();
    reached.resolve();
    await opened.promise;
    state.after();
    return await releasingAfter(() => finished.resolve(), call);
  };
  return { state, through, open: () => opened.resolve(), reached: reached.promise, finished: finished.promise };
}

/** NBF-1 started and at work on the real pool, over the in-memory tracker and code host, with `over` as the dependencies a case holds. */
async function atWork(over: Held = () => ({})) {
  const clock = { ms: Date.UTC(2026, 11, 28, 4, 0, 0) };
  const tracker = createFakeTracker([fakeTicket("NBF-1", { status: "Todo", statusType: "unstarted" })]);
  const source = sourceOf(tracker);
  const made = poolFixture({ keys: ["NBF-1"], now: () => clock.ms, tickets: { workingState: "In Progress" } });
  const codeHost = createFakeCodeHost();
  const pool = made.restart({ source, codeHost, ...over(made, source) });
  await pool.ensureSession();
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  await poolWorkSettled();
  const end = async (outcome: Record<string, unknown>): Promise<void> => {
    clock.ms += 60_000;
    const file = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
    writeFileSync(file, JSON.stringify(outcome));
    utimesSync(file, new Date(clock.ms), new Date(clock.ms));
    made.status.set(NAME, "idle");
    await pool.tick();
  };
  return { made, pool, source, codeHost, tracker, end };
}

function sourceOf(tracker: ReturnType<typeof createFakeTracker>): TicketSource {
  const { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, comment, moveToWorkingState, restoreState } = tracker;
  return { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, comment, moveToWorkingState, restoreState };
}

const left: Left[] = [];

/**
 * Opens `gate` a moment after a call has reached it: long enough that a wait which does not wait for that call has ended first.
 * @param gate the gate that holds the call
 */
async function openSoon(gate: Gate): Promise<void> {
  await gate.reached;
  setTimeout(gate.open, 50);
}

/**
 * Ends the held call 200 ms from now, past the end of the test's body, and has it write into the state folder first.
 * @param gate the gate that holds the call
 * @param stateDirectory the state folder it writes into
 */
function releaseAfterTheTest(gate: Gate, stateDirectory: string): void {
  Object.assign(gate.state, { after: () => {
    mkdirSync(stateDirectory, { recursive: true });
    writeFileSync(join(stateDirectory, "late-write"), "");
  } });
  setTimeout(gate.open, 200);
}

async function assertRemovedAfterItsWork(): Promise<void> {
  const { root, finished, names } = present(left.pop(), "the last pending fixture cleanup");
  await finished;
  assert.deepEqual([names(), existsSync(root)], [[], false]);
}

test("HEY-537: a woken pass is held open past the end of its test", async () => {
  const gate = hold();
  let wake = nothing;
  const run = await atWork((made) => ({
    herdrAsync: (arguments_) => gate.through(() => made.herdr.run(arguments_)),
    herdrEvents: ({ reconnected }) => { wake = reconnected; return nothing; },
  }));
  Object.assign(gate.state, { isShut: true });
  wake();
  await gate.reached;
  assert.ok(run.pool.workNames().includes("a read for a start or a queued run's pass"), run.pool.workNames().join("; "));
  releaseAfterTheTest(gate, run.made.settings.stateDir);
  left.push({ root: run.made.root, finished: gate.finished, names: run.pool.workNames });
});

test("HEY-537: the woken pass had ended before its folder was removed, and the folder stayed removed", assertRemovedAfterItsWork);

test("HEY-537: the refresh of a merged end is held open past the end of its test", async () => {
  const gate = hold();
  const run = await atWork((_made, source) => ({ source: { ...source, stateTypes: (...given: Parameters<NonNullable<TicketSource["stateTypes"]>>) => gate.through(() => source.stateTypes!(...given)) } }));
  run.codeHost.seedPull("a11ign/agent-org", 244, { state: "merged", findings: { title: "t", number: 244, body: "Closes NBF-1\n", sections: [] } });
  Object.assign(gate.state, { isShut: true });
  await run.end({ kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url: PR }], reason: "merged" });
  await gate.reached;
  assert.ok(run.pool.workNames().includes("the tracker refresh"), run.pool.workNames().join("; "));
  releaseAfterTheTest(gate, run.made.settings.stateDir);
  left.push({ root: run.made.root, finished: gate.finished, names: run.pool.workNames });
});

test("HEY-537: the merged end's refresh had ended before its folder was removed, and the folder stayed removed", assertRemovedAfterItsWork);

test("HEY-537: a wait past its limit fails naming the work, and the next wait does not meet that work again", async () => {
  const gate = hold();
  const run = await atWork((made) => ({ herdrAsync: (arguments_) => gate.through(() => made.herdr.run(arguments_)) }));
  Object.assign(gate.state, { isShut: true });
  const pass = run.pool.tick();
  await gate.reached;
  await releasingAfter(gate.open, async () => {
    await assert.rejects(poolWorkSettled(20), /still under way after 20 ms: .*a pass/);
    await poolWorkSettled(20);
  });
  await pass;
});

test("HEY-537: a pass nobody awaits is named until it ends", async () => {
  const gate = hold();
  const run = await atWork((made) => ({ herdrAsync: (arguments_) => gate.through(() => made.herdr.run(arguments_)) }));
  Object.assign(gate.state, { isShut: true });
  const pass = run.pool.tick();
  await gate.reached;
  assert.deepEqual(run.pool.workNames(), ["a pass"]);
  gate.open();
  await pass;
  assert.deepEqual(run.pool.workNames(), []);
});

/** Each case: the call it holds, the outcome that leads to it, and the name the work has while it is held. */
const HELD_AT_A_RUNS_END = [
  { work: "the reads of a pull request at a run's end", name: "NBF-1: the reads of its pull requests at its run's end", held: "readOwnLogin", outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url: PR }], reason: "up" } },
  { work: "the restore of a ticket", name: "NBF-1: the restore of its ticket", held: "restoreState", outcome: { kind: "checked", reason: "read", finished: false, left: "a reading", who: "a person" } },
  { work: "the send-back of a refused outcome", name: "NBF-1: the send-back of its refused outcome", held: "prompt", outcome: { kind: "reviewed" } },
  { work: "a workspace close", name: "a workspace close", held: "close", outcome: { kind: "checked", reason: "read", finished: false, left: "a reading", who: "a person" } },
  { work: "the completion of a done run", name: "the settling of a run's outcome", held: "complete", outcome: { kind: "done", reason: "on main", evidence: ["read it"] } },
] as const;

for (const { work, name, held, outcome } of HELD_AT_A_RUNS_END) {
  test(`HEY-537: ${work} is named until it ends`, async () => {
    const gate = hold();
    const run = await atWork((made, source) => ({
      herdrAsync: (arguments_) => (arguments_.includes(held) ? gate.through(() => made.herdr.run(arguments_)) : Promise.resolve(made.herdr.run(arguments_))),
      source: {
        ...source,
        ...(held === "complete" && { complete: (...given: Parameters<NonNullable<TicketSource["complete"]>>) => gate.through(() => source.complete!(...given)) }),
        ...(held === "restoreState" && { restoreState: (...given: Parameters<NonNullable<TicketSource["restoreState"]>>) => gate.through(() => source.restoreState!(...given)) }),
      },
    }));
    Object.assign(gate.state, { isShut: true });
    if (held === "readOwnLogin") {
      const login = run.codeHost.readOwnLogin.bind(run.codeHost);
      run.codeHost.readOwnLogin = () => gate.through(login);
    }
    const ending = run.end(outcome);
    await Promise.race([ending, gate.reached]);
    assert.ok(run.pool.workNames().includes(name), run.pool.workNames().join("; "));
    gate.open();
    await ending;
    await poolWorkSettled();
    assert.deepEqual(run.pool.workNames(), []);
  });
}

test("HEY-537: the watch of the kept pull requests is named until it ends", async () => {
  const run = await atWork();
  await run.pool.watchFeedback();
  assert.ok(run.pool.workNames().includes("the watch of the kept pull requests"), run.pool.workNames().join("; "));
});

test("HEY-537: the move of a ticket to its working state is named until it ends", async () => {
  const gate = hold();
  Object.assign(gate.state, { isShut: true });
  const source = sourceOf(createFakeTracker([fakeTicket("NBF-1", { status: "Todo", statusType: "unstarted" })]));
  const made = poolFixture({ keys: ["NBF-1"], tickets: { workingState: "In Progress" } });
  const moveToWorkingState = (...given: Parameters<NonNullable<TicketSource["moveToWorkingState"]>>) => gate.through(() => source.moveToWorkingState!(...given));
  const pool = made.restart({ source: { ...source, moveToWorkingState } });
  await pool.tick();
  await releasingAfter(gate.open, () => assert.ok(pool.workNames().includes("the move of NBF-1 to its working state"), pool.workNames().join("; ")));
  await poolWorkSettled();
  assert.deepEqual(pool.workNames(), []);
});

test("HEY-537: work a pool begins while another pool's is waited for is waited for too", async () => {
  const [first, second] = [hold(), hold()];
  const earlier = await atWork((made) => ({ herdrAsync: (arguments_) => first.through(() => made.herdr.run(arguments_)) }));
  const later = await atWork((made) => ({ herdrAsync: (arguments_) => second.through(() => made.herdr.run(arguments_)) }));
  Object.assign(second.state, { isShut: true, after: () => {
    Object.assign(first.state, { isShut: true });
    void earlier.pool.tick();
    void openSoon(first);
  } });
  const pass = later.pool.tick();
  await second.reached;
  const waiting = poolWorkSettled();
  await openSoon(second);
  await waiting;
  assert.deepEqual(earlier.pool.workNames(), []);
  await pass;
});
