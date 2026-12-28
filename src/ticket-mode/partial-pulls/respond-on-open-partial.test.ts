/** HEY-206: a partial run whose pull request is open and whose ticket reads Completed is answered by Respond, and a state set with `set_state` is read again. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { trackerWriteRoute } from "../board-routes/tracker-write-route.ts";
import { runStatus } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { unsettledKeys } from "../queue/queue-transitions.ts";
import type { Board } from "../server/board-types.types.ts";
import { mcpDependenciesOf } from "../server/route-dependencies.ts";

const STEP_1_PR = "https://github.com/a11ign/agent-org/pull/144";
const PR = "https://github.com/a11ign/agent-org/pull/145";
const KEY = "NBF-1";
const STEP_1 = "step 1 of 3: the board half";
const AFTER_STEP_1: Partial<Entry> = { partial: "step 2 of 3: the lab half", steps: [{ step: 1, of: 3, prs: [STEP_1_PR] }] };

/** Press Respond on the run with `fields`, end its pull request as `state`, and assert that the round starts no worker. */
async function assertNotStarted(fields: Partial<Entry>, state: "merged" | "closed"): Promise<void> {
  const made = finishedPartial(fields);
  await made.pool.respond(KEY);
  made.codeHost.seedPull("a11ign/agent-org", 145, { state });
  await made.pool.tick();
  assert.notEqual(made.store.get().entries[0]?.phase, "running", `${state}: no worker starts`);
}

/**
 * NBF-1's run, finished `ready-pr` and partial on the open pull request `PR` with changes requested, over a ticket completed by `by`.
 * @param fields the run's fields that replace the defaults, which are a run of step 1 of 3 with no recorded step
 * @param by who completed the ticket
 */
function finishedPartial(fields: Partial<Entry> = {}, by: "integration" | "person" = "integration") {
  const tracker = createFakeTracker([fakeTicket(KEY, { status: "In Progress", statusType: "started" })]);
  const codeHost = createFakeCodeHost();
  codeHost.seedPull("a11ign/agent-org", 145, { state: "open" });
  const made = poolFixture({ keys: [KEY] });
  const pool = made.restart({ source: tracker, codeHost });
  const partial = fields.partial ?? STEP_1;
  const [entry] = made.store.get().entries;
  made.store.set({ ...made.store.get(), entries: [{ ...entry, phase: "finished", finishedAt: 100, partial, outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: PR }], partial },
    pullStates: { [PR]: "open" }, trackerState: "completed", ...fields }] });
  tracker.linkPull(KEY, PR, "open");
  tracker.completeAs(KEY, by);
  return { ...made, pool, tracker, codeHost };
}

type Made = ReturnType<typeof finishedPartial>;

const run = ({ store }: Made): Entry => store.get().entries[0];

async function assertAnsweredAndStarted(made: Made): Promise<void> {
  const before = run(made);
  await made.pool.respond(KEY);
  const queued = run(made);
  assert.deepEqual([queued.phase, queued.asked, queued.review, queued.partial, queued.steps], ["queued", true, [{ repo: "agent-org", url: PR }], before.partial, before.steps]);
  await made.pool.tick();
  assert.equal(run(made).phase, "running", "the round started");
}

test("HEY-206: Respond queues a round on a partial run with a recorded step whose ticket is completed, and it starts", async () => {
  await assertAnsweredAndStarted(finishedPartial(AFTER_STEP_1));
});

test("HEY-206: the round of a run of step 1 of 3, with no recorded step, is not dropped for its completed ticket", async () => {
  await assertAnsweredAndStarted(finishedPartial());
});

test("HEY-206: Respond answers a partial run whose ticket a person completed", async () => {
  await assertAnsweredAndStarted(finishedPartial({ completedBy: "person" }, "person"));
});

test("HEY-206: Respond refuses a canceled ticket, and a round queued before the ticket was canceled is dropped at its start", async () => {
  const refused = finishedPartial({ trackerState: "canceled" });
  await assert.rejects(refused.pool.respond(KEY), /NBF-1's ticket is closed in the tracker/);
  const late = finishedPartial();
  await late.pool.respond(KEY);
  await late.tracker.setState?.(KEY, "Canceled");
  await late.pool.tick();
  assert.deepEqual(late.store.get().entries, [], "nobody wants the work, so the round is dropped");
});

/** A move of NBF-1, in `made`, to In Progress through the tracker write route with the board's own dependencies. */
async function moveToInProgress(made: Made): Promise<void> {
  const board = { deps: { codeHost: made.codeHost, settings: made.settings }, paths: {}, source: made.tracker, now: () => 100, store: made.store, settings: made.settings, pool: {}, wake: () => {} };
  const dependencies = mcpDependenciesOf(board as unknown as Board);
  const answer = await trackerWriteRoute(dependencies, { method: "POST", path: `/api/tracker/${KEY}/state`, body: { state: "In Progress", reason: "the review needs an answer", confirm: true } });
  assert.equal(answer?.[0], 200, JSON.stringify(answer));
}

test("HEY-206: a ticket a person completed and then moved with set_state is read again at the next refresh, and the run is not Completed", async () => {
  const made = finishedPartial({ completedBy: "person", reopenFailure: "the tracker cannot put a ticket back" }, "person");
  assert.equal(runStatus(run(made)), "completed");
  await moveToInProgress(made);
  assert.deepEqual([run(made).trackerState, run(made).completedBy, run(made).reopenFailure], [undefined, undefined, undefined]);
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).trackerState, runStatus(run(made))], ["started", "awaiting-review"]);
});

test("HEY-206: set_state forgets the state of a run that is not partial while its pull request is open", async () => {
  const made = finishedPartial({ completedBy: "person" }, "person");
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), partial: undefined }] });
  await moveToInProgress(made);
  assert.deepEqual([run(made).trackerState, run(made).completedBy], [undefined, undefined]);
});

test("HEY-206: set_state leaves a run whose whole ticket merged as it was, so the board does not complete the ticket again", async () => {
  const made = finishedPartial({ completedBy: "person" }, "person");
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), partial: undefined, pullStates: { [PR]: "merged" } }] });
  made.tracker.linkPull(KEY, PR, "merged");
  await moveToInProgress(made);
  assert.deepEqual([run(made).trackerState, run(made).completedBy], ["completed", "person"]);
  await made.pool.refreshTracker();
  assert.equal(made.tracker.ticketOf(KEY)?.status, "In Progress", "the person's move stands");
});

test("HEY-206: set_state forgets the state of a partial run whose pull request merged, and leaves a run that has not finished as it was", async () => {
  const merged = finishedPartial({ completedBy: "person", pullStates: { [PR]: "merged" } }, "person");
  await moveToInProgress(merged);
  assert.deepEqual([run(merged).trackerState, run(merged).completedBy], [undefined, undefined]);
  const queued = finishedPartial({ phase: "queued", completedBy: "person" }, "person");
  await moveToInProgress(queued);
  assert.deepEqual([run(queued).trackerState, run(queued).completedBy], ["completed", "person"]);
});

test("HEY-206: a round whose pull request merged or closed before it started is not started on a completed ticket", async () => {
  for (const state of ["merged", "closed"] as const) {
    for (const fields of [{}, AFTER_STEP_1]) await assertNotStarted(fields, state);
  }
});

test("HEY-206: set_state on a partial run whose pull requests closed unmerged has the state read again", async () => {
  const made = finishedPartial({ pullStates: { [PR]: "closed" } });
  made.tracker.linkPull(KEY, PR, "closed");
  await moveToInProgress(made);
  await made.pool.refreshTracker();
  assert.equal(run(made).trackerState, "started");
});

test("HEY-206: a refresh that was reading while set_state moved the ticket does not write the old state back", async () => {
  const made = finishedPartial({ partial: undefined, trackerState: "started" });
  const stateTypes = async (keys: readonly string[]) => {
    await moveToInProgress(made);
    return new Map(keys.map((key): [string, string] => [key, "completed"]));
  };
  await made.restart({ source: { ...made.tracker, stateTypes, changedSince: undefined }, codeHost: made.codeHost }).refreshTracker();
  assert.equal(run(made).trackerState, undefined);
});

test("HEY-206: a refresh records a changed state over a known one, and asks no more of a run whose pull requests settled it once the state is read", async () => {
  const open = finishedPartial({ trackerState: "started" });
  await open.pool.refreshTracker();
  assert.equal(run(open).trackerState, "completed");
  const closed = finishedPartial({ pullStates: { [PR]: "closed" }, trackerState: "started" });
  const merged = finishedPartial({ partial: undefined, pullStates: { [PR]: "merged" }, trackerState: "started" });
  assert.deepEqual([unsettledKeys(closed.store.get()), unsettledKeys(merged.store.get())], [[], []]);
});

test("HEY-206: Respond refuses a partial run on a draft pull request whose ticket is completed, and leaves the run as it was", async () => {
  const made = finishedPartial({ outcome: { kind: "draft-pr", prs: [{ repo: "agent-org", url: PR }] } });
  const before = run(made);
  await assert.rejects(made.pool.respond(KEY), /NBF-1's ticket is completed in the tracker/);
  assert.deepEqual(run(made), before);
});
