/** HEY-537: a pool test's folder is removed only after the work the pool started and does not wait for has ended. Each case holds that work open through a dependency of the real pool. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { poolWorkSettled } from "./pool-settled-fixture.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";

const PR = "https://github.com/a11ign/agent-org/pull/244";
const NAME = herdrName("NBF-1");

/** A gate a test shuts on one call: the call is made once the test opens it, then `after` runs. */
function hold() {
  let open = () => {};
  let reach = () => {};
  let finish = () => {};
  const opened = new Promise<void>((resolve) => { open = resolve; });
  const reached = new Promise<void>((resolve) => { reach = resolve; });
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  const gate = { isShut: false, open: () => open(), reached, finished, after: () => {} };
  const through = async <T>(call: () => T | Promise<T>): Promise<Awaited<T>> => {
    if (!gate.isShut) return await call();
    reach();
    await opened;
    gate.after();
    try {
      return await call();
    } finally {
      finish();
    }
  };
  return Object.assign(gate, { through });
}

/** NBF-1 started and at work on the real pool, over the in-memory tracker and code host, with `over` as the dependencies a case holds. */
async function atWork(over: (made: ReturnType<typeof poolFixture>, source: TicketSource) => Partial<PoolDependencies> = () => ({})) {
  const clock = { ms: Date.UTC(2026, 11, 28, 4, 0, 0) };
  const tracker = createFakeTracker([fakeTicket("NBF-1", { status: "Todo", statusType: "unstarted" })]);
  const { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, comment, moveToWorkingState, restoreState } = tracker;
  const source: TicketSource = { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, comment, moveToWorkingState, restoreState };
  const made = poolFixture({ keys: ["NBF-1"], now: () => clock.ms, tickets: { workingState: "In Progress" } });
  const codeHost = createFakeCodeHost();
  const pool = made.restart({ source, codeHost, ...over(made, source) });
  await pool.ensureSession();
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  await poolWorkSettled();
  /** The worker writes `outcome` and goes idle on it; the pass that reads it is not waited for past its own end. */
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

/** What a case leaves behind for the one that follows it. */
type Left = { root: string; finished: Promise<void>; names: () => string[] };
const left: Left[] = [];

/** Ends the held call 200 ms from now, past the end of the test's body, and has it write into the state folder first. */
function releaseAfterTheTest(gate: ReturnType<typeof hold>, stateDirectory: string): void {
  gate.after = () => {
    mkdirSync(stateDirectory, { recursive: true });
    writeFileSync(join(stateDirectory, "late-write"), "");
  };
  setTimeout(gate.open, 200);
}

async function assertRemovedAfterItsWork(): Promise<void> {
  const { root, finished, names } = left.pop()!;
  await finished;
  assert.deepEqual([names(), existsSync(root)], [[], false]);
}

test("HEY-537: a woken pass is held open past the end of its test", async () => {
  const gate = hold();
  let wake = () => {};
  const run = await atWork((made) => ({
    herdrAsync: (arguments_) => gate.through(() => made.herdr.run(arguments_)),
    herdrEvents: ({ reconnected }) => { wake = reconnected; return () => {}; },
  }));
  gate.isShut = true;
  wake();
  await gate.reached;
  releaseAfterTheTest(gate, run.made.settings.stateDir);
  left.push({ root: run.made.root, finished: gate.finished, names: run.pool.workNames });
});

test("HEY-537: the woken pass had ended before its folder was removed, and the folder stayed removed", assertRemovedAfterItsWork);

test("HEY-537: the refresh of a merged end is held open past the end of its test", async () => {
  const gate = hold();
  const run = await atWork((_made, source) => ({ source: { ...source, stateTypes: () => gate.through(() => source.stateTypes!()) } }));
  run.codeHost.seedPull("a11ign/agent-org", 244, { state: "merged", findings: { title: "t", number: 244, body: "Closes NBF-1\n", sections: [] } });
  gate.isShut = true;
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
  gate.isShut = true;
  const pass = run.pool.tick();
  await gate.reached;
  try {
    await assert.rejects(poolWorkSettled(20), /still under way after 20 ms: .*a pass/);
    await poolWorkSettled(20);
  } finally {
    gate.isShut = false;
    gate.open();
    await pass;
  }
});

test("HEY-537: a pass nobody awaits is named until it ends", async () => {
  const gate = hold();
  const run = await atWork((made) => ({ herdrAsync: (arguments_) => gate.through(() => made.herdr.run(arguments_)) }));
  gate.isShut = true;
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
  { work: "the completion of a done run", name: "the settling of a run's outcome", held: "complete", outcome: { kind: "done", reason: "on main", evidence: ["read it"] } },
] as const;

for (const { work, name, held, outcome } of HELD_AT_A_RUNS_END) {
  test(`HEY-537: ${work} is named until it ends`, async () => {
    const gate = hold();
    const run = await atWork((made, source) => ({
      herdrAsync: (arguments_) => (held === "prompt" && arguments_.includes("prompt") ? gate.through(() => made.herdr.run(arguments_)) : Promise.resolve(made.herdr.run(arguments_))),
      source: {
        ...source,
        ...(held === "complete" ? { complete: (...given: Parameters<NonNullable<TicketSource["complete"]>>) => gate.through(() => source.complete!(...given)) } : {}),
        ...(held === "restoreState" ? { restoreState: (...given: Parameters<NonNullable<TicketSource["restoreState"]>>) => gate.through(() => source.restoreState!(...given)) } : {}),
      },
    }));
    gate.isShut = true;
    if (held === "readOwnLogin") {
      const login = run.codeHost.readOwnLogin.bind(run.codeHost);
      run.codeHost.readOwnLogin = () => gate.through(login);
    }
    await run.end(outcome);
    assert.ok(run.pool.workNames().includes(name), run.pool.workNames().join("; "));
    gate.open();
    await poolWorkSettled();
    assert.deepEqual(run.pool.workNames(), []);
  });
}

test("HEY-537: the watch of the kept pull requests is named until it ends", async () => {
  const run = await atWork();
  await run.pool.watchFeedback();
  assert.ok(run.pool.workNames().includes("the watch of the kept pull requests"), run.pool.workNames().join("; "));
});
