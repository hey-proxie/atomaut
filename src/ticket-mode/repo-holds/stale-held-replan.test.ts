// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the pool runs over the in-memory tracker, herdr and queue; nothing is spawned and no network is reached
/**
 * HEY-211: a queued run held by a repository its stale plan names is planned again at the refresh, because it never starts to be planned there.
 */
import { test } from "node:test";
import { attemptAsync } from "../../lib/attempt.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import type { Entry, Queue, RepoHold as RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";
import { heldRepositoryOf, releaseRepository } from "./holds.ts";
import assert from "node:assert/strict";

const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: 50, configured: "a11ign/agent-org", movedTo: "hey-proxie/atomaut" };
const PLANNER = { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "Run the planner with: unattended: plan {key} into {dir}", state: "Planned" } };
const PLAN = "NBF-1-0001-plan-move.md";
const PLANNED = "Move it.";
const CHANGED = "Move it, but not in agent-org.";
const ticketOf = (description: string) => ({ key: "NBF-1", title: "NBF-1", description, url: "https://linear.app/x/NBF-1", branch: "nbf-1", status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

/**
 * NBF-1 queued, held through its stamped plan's paths, whose ticket the tracker now reads as `description`. `detached` records each file the board detaches.
 *
 * @param description what the tracker reads as the ticket's text
 * @param over the tracker's calls to replace
 */
function heldWithPlan(description: string, over: Partial<TicketSource> = {}) {
  const tracker = createFakeTracker([ticketOf(description)]);
  tracker.attach("NBF-1", PLAN, "# Plan\n");
  const detached: string[][] = [];
  const source: TicketSource = { ...tracker, detachPlan: async (key, titles) => { detached.push([...titles]); await tracker.detachPlan!(key, titles); }, ...over };
  const board = poolFixture({ keys: ["NBF-1"], source, tickets: PLANNER });
  const stamp = { updatedAt: "2026-10-21T09:00:00.000Z", hash: descriptionHash(PLANNED), files: [PLAN], description: PLANNED, named: [] };
  const held: Queue = { ...board.store.get(), repoHolds: { "agent-org": TRANSFER },
    entries: board.store.get().entries.map((entry): Entry => ({ ...entry, repos: [], paths: ["agent-org:src/a.ts"], plannedAgainst: stamp })) };
  board.store.set(held);
  return { ...board, detached, held: () => heldRepositoryOf(board.entry("NBF-1"), board.store.get()) };
}

test("HEY-211: a held run whose plan went stale is a planning run after the refresh, its plan detached, and no repository holds it", async () => {
  const board = heldWithPlan(CHANGED);
  assert.equal(board.held()?.repo, "agent-org", "the stale plan's paths hold it");
  await board.pool.refreshTracker();
  const entry = board.entry("NBF-1");
  assert.deepEqual([entry.plan !== undefined, entry.paths, entry.plannedAgainst], [true, undefined, undefined]);
  assert.deepEqual(board.detached, [[PLAN]]);
  assert.equal(board.held(), undefined);
});

test("HEY-211: with the description the plan was written against, the run stays held and is not planned again", async () => {
  const board = heldWithPlan(PLANNED);
  await board.pool.refreshTracker();
  const entry = board.entry("NBF-1");
  assert.deepEqual([entry.plan, entry.paths, board.detached], [undefined, ["agent-org:src/a.ts"], []]);
  assert.equal(board.held()?.repo, "agent-org");
});

test("HEY-211: when the plan cannot be detached the run stays as it was and the log names it", async () => {
  const board = heldWithPlan(CHANGED, { detachPlan: async () => { throw new Error("Linear answered 500"); } });
  const said: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { said.push(String(chunk)); return write(chunk); }) as typeof process.stderr.write;
  const refreshed = await attemptAsync(() => board.pool.refreshTracker());
  process.stderr.write = write;
  assert.ok(refreshed.ok);
  const entry = board.entry("NBF-1");
  assert.deepEqual([entry.plan, entry.paths], [undefined, ["agent-org:src/a.ts"]]);
  assert.ok(said.join("").includes("NBF-1: its stale plan could not be planned again"), "the log names the key and says why");
});

test("HEY-211: an unheld queued run with a stale plan is only marked, and planned again at its start", async () => {
  const board = heldWithPlan(CHANGED);
  board.store.set(releaseRepository(board.store.get(), "agent-org"));
  await board.pool.refreshTracker();
  const entry = board.entry("NBF-1");
  assert.deepEqual([entry.plan, entry.ticketChange?.to, board.detached], [undefined, CHANGED, []]);
});

test("HEY-211: a held run already filed on another board is not planned again here", async () => {
  const board = heldWithPlan(CHANGED);
  const refiled = { key: "A11-1", board: "atomaut", movedTo: "hey-proxie/atomaut" } as unknown as Entry["refiled"];
  board.store.set({ ...board.store.get(), entries: board.store.get().entries.map((entry) => ({ ...entry, refiled })) });
  await board.pool.refreshTracker();
  assert.deepEqual([board.entry("NBF-1").plan, board.detached], [undefined, []]);
});
