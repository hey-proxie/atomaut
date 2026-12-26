// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, herdr, the tracker and the clock are all injected fakes; nothing is spawned
/**
 * module: a Decisions round takes the next free slot (HEY-135). The shape of A11-254: a `decisions` round was logged, no `started` followed, and its pull requests merged while it waited behind the queue. Over `pool-fixture.ts` with one slot,
 * NBF-1 and NBF-2 can hold a pull request and NBF-3 and NBF-4 are runs queued before the change.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { CRASH_RETRIES } from "../../outside-calls/crash-retry.ts";
import { poolFixture } from "../pool-fixture.ts";
import { settled } from "../standoff/pool-standoff-fixture.ts";
import { retry, type Entry, type Outcome } from "../../queue/queue-entries-and-outcomes.ts";
import type { TicketSource } from "../../ticket-source/source.ts";
import { ticketReadOf } from "../../ticket-source/ticket-read.ts";

const REPO = "a11ign/nbl-ui-netbox";
const MINUTE = 60_000;
const KEYS = ["NBF-1", "NBF-2", "NBF-3", "NBF-4"] as const;
const BEFORE = "Rework the merge flow.\n\n## Decisions (the chairman, 2026-10-24)\n\n- Keep the ruleset.\n";
const AFTER = `${BEFORE}\n## Decisions (the chairman, 2026-10-26)\n\n- Private repositories get a merge bot, not a ruleset.\n`;

/** Four runs queued on one slot, over a tracker whose ticket texts a test changes with `addDecisions`. */
function board() {
  type Key = (typeof KEYS)[number];
  const clock = { ms: 30 * MINUTE };
  const texts = new Map<string, string>(KEYS.map((key) => [key, BEFORE]));
  const fake = createFakeTracker(KEYS.map((key) => fakeTicket(key, { description: BEFORE })));
  const tracker: TicketSource = {
    ...fake,
    read: async (key) => { const held = await fake.read(key); return held === null ? null : { ...held, description: texts.get(key) ?? BEFORE }; },
    texts: async (keys) => new Map(keys.map((key) => [key, { description: texts.get(key) ?? BEFORE, updatedAt: "2026-10-26T21:30:34.076Z" }])),
  };
  const fixture = poolFixture({ keys: KEYS, max: 1, tickets: { drafts: false }, now: () => clock.ms, descriptions: Object.fromEntries(texts), source: tracker });
  const host = createFakeCodeHost("worker-bot");
  const pool = fixture.restart({ codeHost: host });
  const change = (key: Key, over: Partial<Entry>): void => {
    const queue = fixture.store.get();
    fixture.store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, ...over } : entry)) });
  };
  const pull = (key: Key) => {
    const number = KEYS.indexOf(key) + 1;
    return { repo: "nbl-ui-netbox", url: host.seedPull(REPO, number, { head: `h${number}`, body: `Closes ${key}\n`, settled: true, trust: "inside" }).url };
  };
  const finishHoldingPull = (key: Key, over: Partial<Entry> = {}) => {
    const pr = pull(key);
    change(key, { phase: "finished", finishedAt: 15 * MINUTE, outcome: { kind: "ready-pr", prs: [pr] } as Outcome, briefedAgainst: ticketReadOf({ description: BEFORE }, 0), ...over });
    return pr;
  };
  const addDecisions = async (key: Key): Promise<void> => {
    texts.set(key, AFTER);
    clock.ms += MINUTE;
    await pool.refreshTracker();
  };
  const tick = async (): Promise<void> => {
    clock.ms += MINUTE;
    await pool.tick();
    await settled();
  };
  const order = (): string[] => fixture.store.get().entries.filter((entry) => entry.phase === "queued").map((entry) => entry.ticket.key);
  const started = (): string[] => fixture.store.get().entries.filter((entry) => entry.phase === "running").map((entry) => entry.ticket.key);
  const startsOf = (key: Key): number => fixture.store.get().runLog?.[key]?.filter((event) => event.kind === "started").length ?? 0;
  return { clock, fixture, finishHoldingPull, change, pull, addDecisions, tick, order, started, startsOf, entry: (key: Key) => fixture.entry(key) };
}

test("HEY-135: a Decisions round takes the next free slot, ahead of a retried run and fresh runs queued before the change", async () => {
  const { fixture, finishHoldingPull, addDecisions, tick, order, started, startsOf, clock } = board();
  finishHoldingPull("NBF-1");
  finishHoldingPull("NBF-2", { outcome: { kind: "crashed", reason: "fetch failed" } as Outcome });
  fixture.store.set(retry(fixture.store.get(), "NBF-2", { now: clock.ms, why: "crash-retry" }));
  await addDecisions("NBF-1");
  await tick();
  assert.deepEqual(started(), ["NBF-1"]);
  assert.equal(startsOf("NBF-1"), 1, "the round has a `started` event");
  assert.deepEqual(order(), ["NBF-3", "NBF-4", "NBF-2"], "the runs queued before the change wait, in their order");
});

test("HEY-135: a run that crashed with its crash retries used up still gets its Decisions round queued and started", async () => {
  const { finishHoldingPull, change, addDecisions, tick, started, entry, pull } = board();
  const pr = pull("NBF-1");
  finishHoldingPull("NBF-1");
  change("NBF-1", { outcome: { kind: "crashed", reason: "fetch failed (ECONNRESET)" } as Outcome, review: [pr], crashRetry: { count: CRASH_RETRIES } });
  await addDecisions("NBF-1");
  assert.equal(entry("NBF-1").phase, "queued");
  assert.equal(entry("NBF-1").decisions, true);
  await tick();
  assert.deepEqual(started(), ["NBF-1"]);
});

test("HEY-135: two Decisions rounds start in the order their changes came, both ahead of the fresh runs", async () => {
  const { finishHoldingPull, change, addDecisions, tick, order, started } = board();
  finishHoldingPull("NBF-1");
  finishHoldingPull("NBF-2");
  await addDecisions("NBF-2");
  await addDecisions("NBF-1");
  assert.deepEqual(order(), ["NBF-2", "NBF-1", "NBF-3", "NBF-4"]);
  await tick();
  assert.deepEqual(started(), ["NBF-2"]);
  change("NBF-2", { phase: "finished" });
  await tick();
  assert.deepEqual(started(), ["NBF-1"]);
});

test("HEY-135: a queued run with a pull request stacked on it still starts before a Decisions round of its model (A11-370)", async () => {
  const { finishHoldingPull, addDecisions, tick, started } = board();
  finishHoldingPull("NBF-1");
  finishHoldingPull("NBF-2", { stackBase: { key: "NBF-3", repo: "nbl-ui-netbox", branch: "nbf-3" } as Entry["stackBase"] });
  await addDecisions("NBF-1");
  await tick();
  assert.deepEqual(started(), ["NBF-3"]);
});

test("HEY-135: a Decisions round that crashed and is queued again keeps its place ahead of the fresh runs", async () => {
  const { fixture, finishHoldingPull, change, addDecisions, tick, order, startsOf, clock } = board();
  finishHoldingPull("NBF-1");
  await addDecisions("NBF-1");
  await tick();
  change("NBF-1", { phase: "finished", workspace: undefined, pane: undefined, outcome: { kind: "crashed", reason: "fetch failed (ECONNRESET)" } as Outcome });
  fixture.store.set(retry(fixture.store.get(), "NBF-1", { now: clock.ms, why: "crash-retry" }));
  assert.deepEqual(order(), ["NBF-1", "NBF-2", "NBF-3", "NBF-4"]);
  await tick();
  assert.equal(startsOf("NBF-1"), 2, "the retried round took the slot its crash freed, with no tracker refresh in between");
});

for (const over of [{ feedback: "please rename it" }, { asked: true }] satisfies Partial<Entry>[]) {
  test(`HEY-135: a round already waiting takes the Decisions round's place when the Decisions change: ${Object.keys(over).join(',')}`, async () => {
    const { finishHoldingPull, change, addDecisions, tick, order, started, entry, pull } = board();
    const pr = pull("NBF-2");
    finishHoldingPull("NBF-2");
    change("NBF-2", { phase: "queued", queuedAt: 20 * MINUTE, outcome: undefined, review: [pr], ...over });
    assert.deepEqual(order(), ["NBF-1", "NBF-2", "NBF-3", "NBF-4"]);
    await addDecisions("NBF-2");
    assert.deepEqual(order(), ["NBF-2", "NBF-1", "NBF-3", "NBF-4"]);
    assert.equal(entry("NBF-2").decisions, true);
    await tick();
    assert.deepEqual(started(), ["NBF-2"]);
  });
}

for (const over of [{ capRound: {} as Entry["capRound"] }, { standoff: { stage: "planner" } as Entry["standoff"] }] satisfies Partial<Entry>[]) {
  test(`HEY-135: a queued planner's round keeps its place, since its brief does not show the change: ${Object.keys(over).join(',')}`, async () => {
    const { finishHoldingPull, change, addDecisions, order, entry, pull } = board();
    const pr = pull("NBF-2");
    finishHoldingPull("NBF-2");
    change("NBF-2", { phase: "queued", queuedAt: 20 * MINUTE, outcome: undefined, review: [pr], feedback: "the reasons", ...over });
    await addDecisions("NBF-2");
    assert.deepEqual(order(), ["NBF-1", "NBF-2", "NBF-3", "NBF-4"]);
    assert.equal(entry("NBF-2").decisions, undefined);
  });
}

test("HEY-135: a queued round a person approved drafts for keeps its place, since a draft cannot merge", async () => {
  const { finishHoldingPull, change, addDecisions, order, entry, pull } = board();
  const pr = pull("NBF-2");
  finishHoldingPull("NBF-2");
  change("NBF-2", { phase: "queued", queuedAt: 20 * MINUTE, outcome: undefined, review: [pr] });
  await addDecisions("NBF-2");
  assert.deepEqual(order(), ["NBF-1", "NBF-2", "NBF-3", "NBF-4"]);
  assert.equal(entry("NBF-2").decisions, undefined, "it stays an approved round, whose brief marks the drafts ready");
});
