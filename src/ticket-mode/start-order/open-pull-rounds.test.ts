/** HEY-450: on the real pool, the fix round of an open pull request starts before new work, and is not passed over for smaller new work */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { waitNote } from "../board-view/pull-status-and-notes/waits-text.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import type { BoardRoom, Changed } from "./open-pull-rounds.types.ts";

const [URGENT, HIGH, LOW] = [1, 2, 4];
const PULL = { repo: "nbl-ui-netbox", url: "https://github.com/a11ign/nbl-ui-netbox/pull/1" };
const ROUND: Partial<Entry> = { review: [PULL], feedback: "rename it" };

/** A lease that takes nothing, so the host is not one with nothing under way, which always starts one. */
const HELD_LEASE = { id: "l", unit: null, name: "shell", jobs: 0, memoryBytes: 0, pid: 1, at: 0, baselineBytes: 0 };

const peaksOf = (gb: number) => Array.from({ length: 3 }, (_, at) => ({ memoryBytes: gb * GB, cores: 0.5, at }));

/** A host with `free` GB available at `at`, whose rounds were measured at 10 GB, and its workers, talk sessions and the rounds of its small tickets at 1 GB. */
const hostWith = (free: number, at = 0): HostView => ({ sample: hostSample({ at, availableBytes: free * GB + FLOOR }), state: { state: "calm", why: "nothing stalls", quiet: 0 }, ledger: [HELD_LEASE],
  peaks: { "run:round:nbl-ui-netbox": peaksOf(10), "run:round:nbl-ui-netbox/Small": peaksOf(1), "run:worker:nbl-ui-netbox": peaksOf(1), "run:talk:nbl-ui-netbox": peaksOf(1) } });

testEach("HEY-450: a queued round starts before new tickets of a higher priority queued earlier, and an urgent one before it", [
  { name: "high new tickets", priority: HIGH, started: "NBF-3" },
  { name: "one new ticket urgent", priority: URGENT, started: "NBF-1" },
], async ({ priority, started }) => {
  const run = board(["NBF-1", "NBF-2", "NBF-3"], { "NBF-1": { priority }, "NBF-2": { priority: HIGH }, "NBF-3": { priority: LOW, entry: ROUND } }, { max: 1 });
  await run.pool.tick();
  assert.deepEqual(Object.entries(run.phases()).filter(([, phase]) => phase !== "queued"), [[started, "running"]]);
});

/** One live run, two small new tickets and a round queued behind them, with 8 GB free: the small tickets fit and the round, at 12 GB, does not. */
const LIVE: Partial<Entry> = { phase: "running" };
const shortBoard = (over: Readonly<Record<string, Changed>> = {}) => board(["NBF-0", "NBF-1", "NBF-2", "NBF-3"], { "NBF-0": { entry: LIVE }, "NBF-1": { priority: HIGH }, "NBF-2": { priority: HIGH }, "NBF-3": { priority: LOW, entry: ROUND }, ...over }, { free: 8 });

test("HEY-450: a round with a large learnt need starts next when small new tickets are queued behind it", async () => {
  const run = shortBoard();
  await run.pool.tick();
  assert.deepEqual(run.phases(), { "NBF-0": "running", "NBF-1": "queued", "NBF-2": "queued", "NBF-3": "queued" });
  assert.equal(run.entry("NBF-3").fitWait?.brief, "needs 12.0 GB");
  assert.equal(run.entry("NBF-1").fitWait, undefined, "a held run is not asked whether it fits, so it claims nothing");
  assert.equal(waitNote(run.entry("NBF-1"), run.store.get().entries), "Waits behind NBF-3's round on an open pull request, which needs 12.0 GB");
  run.host.view = hostWith(16, 200);
  await run.pool.tick();
  assert.equal(run.phases()["NBF-3"], "running");
  assert.equal(waitNote(run.entry("NBF-1"), run.store.get().entries), null);
});

testEach("HEY-450: the room kept for a round does not hold back", [
  { name: "an urgent ticket", other: { priority: URGENT } },
  { name: "a talk session", other: { priority: LOW, entry: { talk: true } } },
  { name: "a smaller round", other: { priority: LOW, labels: ["Small"], entry: ROUND } },
], async ({ other }) => {
  const run = shortBoard({ "NBF-2": other });
  await run.pool.tick();
  assert.notEqual(run.phases()["NBF-2"], "queued");
  assert.equal(run.phases()["NBF-3"], "queued");
});

test("HEY-450: a batch whose run has its slot is not asked again whether it fits", () => {
  const run = shortBoard();
  const queue = run.store.get();
  const batch = queue.entries.map((entry) => (["NBF-1", "NBF-2"].includes(entry.ticket.key) ? { ...entry, batch: "b1", blockers: [], blockersReadAt: 0, paths: [] } : entry)).filter(({ ticket }) => ticket.key !== "NBF-3");
  const asked: string[] = [];
  const isFirstAsked = (entry: Entry): boolean => {
    asked.push(entry.ticket.key);
    return asked.length === 1;
  };
  const started = nextStarts({ ...queue, entries: batch }, { load: 0, cores: 4, fits: isFirstAsked });
  assert.deepEqual([asked, started.map(({ ticket }) => ticket.key)], [["NBF-1"], ["NBF-1", "NBF-2"]]);
});

/** Fits the run of `entry` unless it is NBF-3, the round. */
const isNotTheRound = (entry: Entry): boolean => entry.ticket.key !== "NBF-3";

test("HEY-450: a batch with an urgent ticket starts whole past a round that does not fit, its other members queued first too", () => {
  const run = shortBoard({ "NBF-2": { priority: URGENT }, "NBF-3": { priority: URGENT, entry: ROUND } });
  const queue = run.store.get();
  const entries = queue.entries.map((entry) => (["NBF-1", "NBF-2"].includes(entry.ticket.key) ? { ...entry, batch: "b1", blockers: [], blockersReadAt: 0, paths: [] } : entry));
  const [live, low, urgent, round] = entries;
  const started = nextStarts({ ...queue, entries: [live, round, low, urgent] }, { load: 0, cores: 4, fits: isNotTheRound });
  assert.deepEqual(started.map(({ ticket }) => ticket.key), ["NBF-1", "NBF-2"]);
});

test("HEY-450: a round held for its ticket's CI spend keeps no room", async () => {
  const run = shortBoard({ "NBF-3": { priority: LOW, entry: { ...ROUND, ciHold: { reason: "its CI spend" } as Entry["ciHold"] } } });
  await run.pool.tick();
  assert.deepEqual([run.phases()["NBF-1"], run.phases()["NBF-2"]], ["running", "running"]);
});

/** A pool over `keys` in that queue order, each changed by `over`, with `max` slots, on a host with `free` GB when one is given. */
function board(keys: readonly string[], over: Readonly<Record<string, Changed>>, { max = 8, free }: BoardRoom = {}) {
  const made = poolFixture({ keys, max });
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => {
    const { priority = 0, labels = [], entry: fields = {} } = over[entry.ticket.key] ?? {};
    return { ...entry, repos: ["nbl-ui-netbox"], ticket: { ...entry.ticket, priority, labels: labels.map((name) => ({ name, group: null })) }, ...fields };
  }) });
  const host = { view: free === undefined ? undefined : hostWith(free) };
  const pool = made.restart(free === undefined ? {} : { hostView: () => present(host.view, "the host view the pool reads") });
  const phases = (): Record<string, string> => Object.fromEntries(made.store.get().entries.map(({ ticket, phase }) => [ticket.key, phase]));
  return { ...made, pool, host, phases };
}
