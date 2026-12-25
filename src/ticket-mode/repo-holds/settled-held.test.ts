// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the pool runs over the in-memory tracker, herdr and queue; nothing is spawned and no network is reached
/**
 * HEY-211: a held run's needs-you item leaves with its ticket, when the ticket is Canceled or Done and when the run is removed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { boardSignalsPath, loadSignals } from "../board-signals/store.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Queue, RepoHold as RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { Ticket } from "../ticket-source/source.ts";

const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: 50, configured: "a11ign/agent-org", movedTo: "hey-proxie/atomaut" };
const ticketOf = (key: string, statusType: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: statusType, statusOrder: 0, team: "NBF", project: null, priority: 0, statusType }) as Ticket;

/**
 * One held run, NBF-1, whose ticket the tracker reads as `statusType`; the pool is not started, so the run stays queued.
 *
 * @param statusType the state type the tracker gives the ticket
 * @param tracker the tracker the pool reads
 */
function heldBoard(statusType: string, tracker = createFakeTracker([ticketOf("NBF-1", statusType)])) {
  const board = poolFixture({ keys: ["NBF-1"], source: tracker });
  const held: Queue = { ...board.store.get(), repoHolds: { "agent-org": TRANSFER }, entries: board.store.get().entries.map((entry) => ({ ...entry, repos: ["agent-org"] })) };
  board.store.set(held);
  return { ...board, keys: () => board.store.get().entries.map(({ ticket }) => ticket.key), items: () => loadSignals(board.settings.stateDir).filter(({ kind }) => kind === "needs-you").map(({ key }) => key) };
}

test("HEY-211: a held run whose ticket is Canceled is taken off the queue with a removed event, and its needs-you item goes", async () => {
  const board = heldBoard("canceled");
  await board.pool.refreshTracker();
  assert.deepEqual([board.keys(), board.items()], [[], []]);
  assert.equal(board.store.get().runLog?.["NBF-1"]?.at(-1)?.kind, "removed", "the run log says it was removed");
});

test("HEY-211: a held run whose ticket is Done is dropped the same way", async () => {
  const board = heldBoard("completed");
  await board.pool.refreshTracker();
  assert.deepEqual([board.keys(), board.items()], [[], []]);
});

test("HEY-211: a held run whose ticket is still started stays queued and listed", async () => {
  const board = heldBoard("started");
  await board.pool.refreshTracker();
  assert.deepEqual([board.keys(), board.items()], [["NBF-1"], ["NBF-1"]]);
});

test("HEY-211: when the tracker's state read throws, every held run and its item stay", async () => {
  const tracker = createFakeTracker([ticketOf("NBF-1", "canceled")]);
  const board = heldBoard("canceled", Object.assign(tracker, { stateTypes: async () => { throw new Error("Linear answered 500"); } }));
  await board.pool.refreshTracker();
  assert.deepEqual([board.keys(), board.items()], [["NBF-1"], ["NBF-1"]]);
});

test("HEY-211: remove rewrites the list at once: the item is gone when remove resolves, with no sweep run", async () => {
  const board = heldBoard("started");
  await board.pool.refreshTracker();
  assert.deepEqual(board.items(), ["NBF-1"]);
  await board.pool.remove("NBF-1");
  assert.deepEqual(board.items(), []);
});

test("HEY-211: a list that cannot be written does not fail the remove, and the run is off the queue", async () => {
  const board = heldBoard("started");
  await board.pool.refreshTracker();
  const path = boardSignalsPath(board.settings.stateDir);
  rmSync(path);
  mkdirSync(join(path, "blocks-the-rename"), { recursive: true });
  await assert.doesNotReject(board.pool.remove("NBF-1"));
  assert.deepEqual(board.keys(), []);
});
