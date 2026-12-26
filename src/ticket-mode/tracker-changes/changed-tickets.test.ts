// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, herdr, the tracker and the clock are all injected fakes; nothing is spawned
/** module: HEY-288, over the real pool and the contract's in-memory tracker with its calls counted: a ticket's state and text are read again only when the tracker says it changed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { decisionLanded } from "../pool-ticket-text/pool-decisions-change.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { Reads, FakeTicketOptions, DuringHooks } from "./changed-tickets.types.ts";

const MINUTE = 60_000;
/** Finished and unsettled, with a pull request open, so its state and its text are both followed. */
const WATCHED = "NBF-1";
/** Finished and unsettled, with no pull request, so only its state is followed. */
const PLAIN = "NBF-2";
const BEFORE = "Rework the merge flow.";
async function plainStateAfterRefresh(over: Partial<TicketSource>): Promise<string | undefined> {
  const { refresh, entry } = board(over);
  await refresh();
  return entry(PLAIN).trackerState;
}

/** A board of two finished runs, over a fake tracker whose reads are counted, and can be failed or followed by a change. `over` replaces reads of the tracker; `isPlainFinished` false leaves the second run queued. */
function board({ isPlainFinished = true, ...over }: Partial<TicketSource> & Readonly<FakeTicketOptions> = {}) {
  const clock = { ms: 60 * MINUTE };
  const fake = createFakeTracker([WATCHED, PLAIN].map((key) => fakeTicket(key, { description: BEFORE, updatedAt: "2026-01-01T00:00:00.000Z" })));
  const reads: Reads = { changedSince: [], stateTypes: [], texts: [] };
  const during: DuringHooks = {};
  const failing = { changedSince: false, stateTypes: false };
  const refuse = (read: keyof typeof failing): void => {
    if (failing[read] === true) throw new Error(`${read} refused`);
  };
  const tracker: TicketSource = {
    ...fake,
    changedSince: async (since) => { reads.changedSince.push(since); refuse("changedSince"); return fake.changedSince!(since); },
    stateTypes: async (keys) => { reads.stateTypes.push([...keys]); refuse("stateTypes"); return fake.stateTypes!(keys); },
    texts: async (keys) => { reads.texts.push([...keys]); const answer = await fake.texts!(keys); await during.texts?.(); return answer; },
    ...over,
  };
  const fixture = poolFixture({ keys: [WATCHED, PLAIN], now: () => clock.ms, source: tracker });
  const finish = (key: string, change: Partial<Entry>): void => {
    const queue = fixture.store.get();
    fixture.store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, phase: "finished", finishedAt: 0, ...change } : entry)) });
  };
  finish(WATCHED, { outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/a11ign/nbl-ui-netbox/pull/1" }] }, briefedAgainst: ticketReadOf({ description: BEFORE }, 0) });
  const finishPlain = (): void => finish(PLAIN, { outcome: { kind: "needs-human", reason: "a question", escalation: "access" } });
  if (isPlainFinished) finishPlain();
  const refresh = async (minutes = 2): Promise<Reads> => {
    clock.ms += minutes * MINUTE;
    for (const list of Object.values(reads)) list.length = 0;
    await fixture.pool.refreshTracker();
    return structuredClone(reads);
  };
  return { fake, clock, refresh, during, failing, finishPlain, store: fixture.store, entry: fixture.entry };
}

test("HEY-288: no ticket is read when none changed", async () => {
  const { refresh, entry } = board();
  const first = await refresh();
  assert.deepEqual([first.changedSince.length, first.stateTypes, first.texts], [0, [[WATCHED, PLAIN]], [[WATCHED]]], "the board's start reads every ticket, as before");
  await refresh();
  const quiet = await refresh();
  assert.deepEqual([quiet.changedSince.length, quiet.stateTypes, quiet.texts], [1, [], []]);
  assert.equal(entry(PLAIN).trackerState, "unstarted");
});

test("HEY-288: a changed ticket is read once, although the overlap returns it again", async () => {
  const { fake, refresh } = board();
  await refresh();
  await refresh();
  await fake.updateTicketText!(WATCHED, { description: "Changed." });
  const changed = await refresh();
  assert.deepEqual([changed.stateTypes, changed.texts], [[[WATCHED]], [[WATCHED]]]);
  const again = await refresh();
  assert.deepEqual([again.stateTypes, again.texts], [[], []]);
});

test("HEY-288: the query asks from the last refresh's start, less the overlap", async () => {
  const { clock, refresh } = board();
  await refresh();
  const startedAt = clock.ms;
  const refreshResult = await refresh();
  assert.deepEqual(refreshResult.changedSince, [startedAt - 5 * MINUTE]);
});

test("HEY-288: a change made during a read is read at the next refresh, and the board has the new text", async () => {
  const { fake, refresh, during, entry } = board();
  during.texts = async () => {
    during.texts = undefined;
    await fake.updateTicketText!(WATCHED, { description: "Changed while it was read." });
    fake.setPriority(WATCHED, 1);
  };
  await refresh();
  assert.equal(entry(WATCHED).ticket.priority, 0, "the read answered before the change");
  const next = await refresh();
  assert.deepEqual([next.texts, entry(WATCHED).ticket.priority], [[[WATCHED]], 1]);
  const refreshResult = await refresh();
  assert.deepEqual(refreshResult.texts, []);
});

test("HEY-288: a failed query does not move the time forward, is said once, and the board keeps what it has", async () => {
  const { clock, refresh, failing, entry } = board();
  await refresh();
  const lastGood = clock.ms - 5 * MINUTE;
  failing.changedSince = true;
  let asked: Reads | undefined;
  const lines = await logged(async () => {
    await refresh();
    asked = await refresh();
  });
  assert.deepEqual([asked?.changedSince, asked?.stateTypes, asked?.texts, entry(PLAIN).trackerState], [[lastGood], [], [], "unstarted"]);
  assert.equal(lines.filter((line) => line.includes("could not say which tickets changed")).length, 1, lines.join(""));
  failing.changedSince = false;
  const refreshResult = await refresh();
  assert.deepEqual(refreshResult.changedSince, [lastGood]);
});

test("HEY-288: a failed read the query caused does not move the time forward, and is made again", async () => {
  const { fake, clock, refresh, failing } = board();
  await refresh();
  await refresh();
  const lastGood = clock.ms - 5 * MINUTE;
  await fake.setState!(PLAIN, "In Progress");
  failing.stateTypes = true;
  const refreshResult = await refresh();
  assert.deepEqual(refreshResult.stateTypes, [[PLAIN]]);
  failing.stateTypes = false;
  const retried = await refresh();
  assert.deepEqual([retried.changedSince, retried.stateTypes], [[lastGood], [[PLAIN]]]);
});

test("HEY-288: the 20-minute full read reads every ticket, and picks up a change the query never reported", async () => {
  const { fake, refresh, entry } = board({ changedSince: async () => [] });
  await refresh();
  await fake.setState!(PLAIN, "In Progress");
  const refreshResult = await refresh(18);
  assert.deepEqual(refreshResult.stateTypes, []);
  const full = await refresh(2);
  assert.deepEqual([full.stateTypes, full.texts, entry(PLAIN).trackerState], [[[WATCHED, PLAIN]], [[WATCHED]], "started"]);
});

test("HEY-288: a ticket newly on the board is read although it did not change", async () => {
  const { refresh, entry, finishPlain } = board({ changedSince: async () => [], isPlainFinished: false });
  const refreshResultNext = await refresh();
  assert.deepEqual(refreshResultNext.stateTypes, [[WATCHED]]);
  finishPlain();
  const refreshResultLater = await refresh();
  assert.deepEqual([refreshResultLater.stateTypes, entry(PLAIN).trackerState], [[[PLAIN]], "unstarted"]);
});

test("HEY-288: an unfinished run's ticket is still read every refresh, for its priority", async () => {
  const { refresh, entry } = board({ changedSince: async () => [], isPlainFinished: false });
  await refresh();
  const quiet = await refresh();
  assert.equal(entry(PLAIN).phase, "queued");
  assert.deepEqual(quiet.texts, [[PLAIN]]);
});

test("HEY-288: a tracker without changedSince is read as before", async () => {
  const { refresh } = board({ changedSince: undefined });
  await refresh();
  const next = await refresh();
  assert.deepEqual([next.stateTypes, next.texts], [[[WATCHED, PLAIN]], [[WATCHED]]]);
});

test("HEY-288: a text held from before the board wrote a decision does not take the mark of the unanswered decision away", async () => {
  const { refresh, store, entry } = board({ changedSince: async () => [] });
  store.set({ ...store.get(), entries: store.get().entries.map((each) => (each.ticket.key === WATCHED ? { ...each, workspace: "w1", pane: "w1:p1" } : each)) });
  await refresh();
  const description = `${BEFORE}\n\n## Decisions (the owner, 2026-12-24)\n\n- Keep the ruleset.\n`;
  store.set(decisionLanded(store.get(), { key: WATCHED, description, updatedAt: "2026-02-01T00:00:00.000Z" }, 1));
  assert.ok(entry(WATCHED).decisionsPending, "the board's write marked the run");
  const refreshResult = await refresh();
  assert.deepEqual(refreshResult.texts, [], "the held text answered");
  assert.ok(entry(WATCHED).decisionsPending);
});

test("HEY-288: a tracker whose reads are methods of its own object is read through it", async () => {
  for (const changedSince of [undefined, async () => []]) {
    const own = {
      changedSince,
      type: "started",
      async stateTypes(keys: readonly string[]) {
        return new Map(keys.map((key) => [key, own.type]));
      },
    };
    assert.equal(await plainStateAfterRefresh(own), "started");
  }
});
