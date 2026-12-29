import assert from "node:assert/strict";
import { test } from "node:test";

import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { logOf } from "../queue/run-log.ts";
import { removalsOf } from "../removals/removals.ts";
import type { CapturedAct, Restore } from "./pool-settled-drop.types.ts";

/** Run `act` with the board's log captured, and return the lines it wrote. */
async function captureStderr(act: CapturedAct): Promise<string[]> {
  const written: string[] = [];
  await whileRecording(recordStderr(written), act);
  return written;
}

function recordStderr(written: string[]): Restore {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

async function whileRecording(restore: Restore, act: CapturedAct): Promise<void> {
  try {
    await act();
  } finally {
    restore();
  }
}

const dropLine = (key: string, type: string): string => `ticket:serve: ${key}: its ticket is ${type} in the tracker, so the board dropped its queued run instead of starting it\n`;
const tracker = (...keys: string[]) => createFakeTracker(keys.map((key) => fakeTicket(key)));
const isOnQueue = (made: ReturnType<typeof poolFixture>): boolean => made.store.get().entries.some((entry) => entry.ticket.key === "NBF-1");

test("HEY-158: a queued ticket moved to Done is dropped on the next tick, not started, with `removed` in its run log and a board-log line", async () => {
  const fake = tracker("NBF-1");
  const made = poolFixture({ keys: ["NBF-1"], source: fake });
  await fake.setState?.("NBF-1", "Done");
  const written = await captureStderr(() => made.pool.tick());
  assert.equal(isOnQueue(made), false);
  assert.equal(made.herdr.envs.size, 0, "no pane was opened");
  assert.equal(logOf(made.store.get(), "NBF-1").at(-1)?.kind, "removed");
  assert.deepEqual(removalsOf(made.store.get()), {}, "HEY-574: the board's own drop is no person's removal");
  assert.deepEqual(written.filter((line) => line.includes("dropped its queued run")), [dropLine("NBF-1", "completed")]);
});

test("HEY-158: a Canceled ticket is dropped too, and so is a queued planning run", async () => {
  const fake = tracker("NBF-1", "NBF-2");
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], source: fake, planFirst: ["NBF-2"] });
  await fake.setState?.("NBF-1", "Canceled");
  await fake.setState?.("NBF-2", "Done");
  const written = await captureStderr(() => made.pool.tick());
  assert.deepEqual(made.store.get().entries.map((entry) => entry.ticket.key), []);
  assert.deepEqual(written.filter((line) => line.includes("dropped its queued run")).toSorted((left, right) => Number(left > right) - Number(left < right)), [dropLine("NBF-1", "canceled"), dropLine("NBF-2", "completed")]);
});

test("HEY-158: of two tickets queued together, only the one still open is started", async () => {
  const fake = tracker("NBF-1", "NBF-2");
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], source: fake });
  await fake.setState?.("NBF-1", "Done");
  await made.pool.tick();
  assert.equal(isOnQueue(made), false);
  assert.equal(made.entry("NBF-2").phase, "running");
});

test("HEY-158: a state the tracker cannot read starts the run as queued, and says so", async () => {
  const fake = tracker("NBF-1");
  const failing: TicketSource = { ...fake, stateTypes: async () => { throw new Error("Linear answered 500"); } };
  const made = poolFixture({ keys: ["NBF-1"], source: failing });
  const written = await captureStderr(() => made.pool.tick());
  assert.equal(made.entry("NBF-1").phase, "running");
  assert.ok(written.includes("ticket:serve: NBF-1: the board could not read its state before the start (Linear answered 500), so it starts as queued\n"));
});

test("HEY-158: a state read that does not answer within the read limit starts the run as queued", async () => {
  const fake = tracker("NBF-1");
  const silent: TicketSource = { ...fake, stateTypes: () => new Promise(() => {}) };
  const made = poolFixture({ keys: ["NBF-1"], source: silent });
  const pool = made.restart({ source: silent, readMs: 20 });
  const written = await captureStderr(() => pool.tick());
  assert.equal(made.entry("NBF-1").phase, "running");
  assert.ok(written.some((line) => line.includes("NBF-1: the board could not read its state before the start")));
});

test("HEY-158: a source with no `stateTypes` is asked ticket by ticket", async () => {
  const fake = tracker("NBF-1");
  const bare: TicketSource = { ...fake, stateTypes: undefined };
  const made = poolFixture({ keys: ["NBF-1"], source: bare });
  await fake.setState?.("NBF-1", "Done");
  await made.pool.tick();
  assert.equal(isOnQueue(made), false);
});

test("HEY-158: a later step of a partial run on a ticket the integration completed is not dropped: its start puts the ticket back", async () => {
  const fake = tracker("NBF-1");
  const made = poolFixture({ keys: ["NBF-1"], source: fake });
  const [entry] = made.store.get().entries;
  made.store.set({ ...made.store.get(), entries: [{ ...entry, steps: [{ step: 1, of: 3, prs: ["https://github.com/a11ign/agent-org/pull/1"] }] }] });
  await fake.setState?.("NBF-1", "Done");
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").phase, "running");
});

test("HEY-158: a review round on a partial run, holding the steps that remain, is not dropped when its ticket reads Done", async () => {
  const fake = tracker("NBF-1");
  const made = poolFixture({ keys: ["NBF-1"], source: fake });
  const [entry] = made.store.get().entries;
  made.store.set({ ...made.store.get(), entries: [{ ...entry, review: [], steps: [{ step: 1, of: 3, prs: ["https://github.com/a11ign/agent-org/pull/1"] }] }] });
  await fake.setState?.("NBF-1", "Done");
  await made.pool.tick();
  assert.equal(isOnQueue(made), true);
});

/** NBF-1 queued as a round with `fields`, on a ticket moved to `state`, and whether a tick kept it. */
async function isKept(fields: Record<string, unknown>, state: string): Promise<boolean> {
  const fake = tracker("NBF-1");
  const made = poolFixture({ keys: ["NBF-1"], source: fake });
  const queue = made.store.get();
  made.store.set({ ...queue, entries: [{ ...queue.entries[0], review: [{ repo: "agent-org", url: "https://github.com/a11ign/agent-org/pull/145" }], ...fields }] });
  await fake.setState?.("NBF-1", state);
  await made.pool.tick();
  return isOnQueue(made);
}

test("HEY-206: a person's round on a partial run with no recorded step is kept when its ticket is Done, and dropped when it is Canceled", async () => {
  const partial = { asked: true, partial: "step 1 of 3" };
  assert.deepEqual([await isKept(partial, "Done"), await isKept(partial, "Canceled")], [true, false]);
});

test("HEY-206: a round on a run that is not partial, and one on a partial run that nobody asked for, are dropped when the ticket is Done", async () => {
  assert.deepEqual([await isKept({ asked: true }, "Done"), await isKept({ partial: "step 1 of 3" }, "Done")], [false, false]);
});

/** NBF-1 queued as a person's round on a partial run with a recorded step, plus `fields`, whose pull requests are in `states`, on a ticket moved to `state`, and whether a tick kept it. */
async function isStepRoundKept(states: readonly ("open" | "merged")[], state: string, fields: Record<string, unknown> = {}): Promise<boolean> {
  const fake = tracker("NBF-1");
  const codeHost = createFakeCodeHost();
  const review = states.map((pull, index) => {
    codeHost.seedPull("a11ign/agent-org", index + 1, { state: pull });
    return { repo: "agent-org", url: `https://github.com/a11ign/agent-org/pull/${index + 1}` };
  });
  const made = poolFixture({ keys: ["NBF-1"] });
  const queue = made.store.get();
  made.store.set({ ...queue, entries: [{ ...queue.entries[0], asked: true, partial: "step 2 of 3", steps: [{ step: 1, of: 3, prs: [] }], review, ...fields }] });
  await fake.setState?.("NBF-1", state);
  await made.restart({ source: fake, codeHost }).tick();
  return logOf(made.store.get(), "NBF-1").every(({ kind }) => kind !== "removed" && kind !== "round-dropped");
}

test("HEY-206: a person's round on a partial run is dropped on a completed ticket only when every pull request of it has ended", async () => {
  assert.deepEqual([await isStepRoundKept(["merged"], "Done"), await isStepRoundKept(["merged", "open"], "Done"), await isStepRoundKept(["merged"], "Canceled")], [false, true, true]);
});

test("HEY-206: a round that holds its next step is kept whatever their pull requests say", async () => {
  const held = { step: 2, of: 3, prs: [] };
  assert.equal(await isStepRoundKept(["merged"], "Done", { afterRound: held }), true);
});
