// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker and the clock are injected; the pool is driven over fakes
/**
 * HEY-297: since when the board has stood with a free slot and queued runs none of which can start
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { memoryDrain, poolFixture } from "../pool-fixture.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import { recordBlockers, recordPaths } from "../../queue/queue-transitions.ts";
import type { Blocker } from "../../ticket-source/source.ts";

const BLOCKER: Blocker = { key: "NBF-0", state: "started", status: "In Progress", pulls: {} };

/** A pool of two queued runs of a board of three slots, on a clock the test sets, with each run blocked or not. */
function fixture() {
  const clock = { at: 100 };
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], max: 3, now: () => clock.at });
  const block = (blockers: readonly Blocker[]) => {
    const recorded = recordBlockers(made.store.get(), new Map([["NBF-1", blockers], ["NBF-2", blockers]]), clock.at);
    made.store.set(recordPaths(recorded, new Map([["NBF-1", []], ["NBF-2", []]])));
  };
  const heldForMs = () => made.pool.figures().runs.idleHeldForMs;
  return { clock, made, block, heldForMs };
}

test("HEY-297: idleHeldForMs counts from the first reading that found a free slot, queued work and nothing startable, and is null once a run is startable", () => {
  const { clock, block, heldForMs } = fixture();
  block([]);
  assert.equal(heldForMs(), null, "the runs could start");
  block([BLOCKER]);
  assert.equal(heldForMs(), 0);
  clock.at += 600_000;
  assert.equal(heldForMs(), 600_000);
  block([]);
  assert.equal(heldForMs(), null);
  block([BLOCKER]);
  assert.equal(heldForMs(), 0, "a new stretch");
});

test("HEY-297: a paused board, a board with no free slot and one with nothing queued are not idle on held work", () => {
  const { made, block, heldForMs } = fixture();
  block([BLOCKER]);
  made.store.set({ ...made.store.get(), paused: true });
  assert.equal(heldForMs(), null);
  made.store.set({ ...made.store.get(), paused: false, max: 1 });
  made.store.set(replace(made.store.get(), "NBF-1", (entry) => ({ ...entry, phase: "running", workspace: "w1", pane: "w1:p1", startedAt: 50 })));
  assert.equal(heldForMs(), null);
  made.store.set({ ...made.store.get(), max: 3 });
  assert.equal(heldForMs(), 0);
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.filter((entry) => entry.phase !== "queued") });
  assert.equal(heldForMs(), null);
});

test("HEY-297: a board that holds on purpose, as while an update drains, is not idle on held work", async () => {
  const drain = memoryDrain();
  const made = poolFixture({ keys: ["NBF-1"], drain, now: () => 100 });
  drain.current = { kind: "draining", record: { target: "v0.280.0", since: new Date(0).toISOString(), deadline: new Date(1e12).toISOString(), stopped: [] } };
  await made.pool.tick();
  assert.equal(made.pool.figures().runs.idleHeldForMs, null);
});
