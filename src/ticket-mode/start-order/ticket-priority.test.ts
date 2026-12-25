// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, herdr, the tracker and the clock are all injected fakes; nothing is spawned
/** module: a run follows the priority its ticket has in the tracker now (HEY-312) -- on a pool over the fake tracker, through the board's refresh */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { FixtureOptions } from "../pool/pool-fixture.types.ts";
import { PLANNER, settled } from "../pool/standoff/pool-standoff-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketText } from "../../plugins/contracts/tracker.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { startPlaces } from "./start-place.ts";
import { withTicketPriorities } from "./ticket-priority.ts";

const [URGENT, HIGH, LOW, NONE] = [1, 2, 4, 0];
const PULL = { repo: "atomaut", url: "https://github.com/hey-proxie/atomaut/pull/1" };

/** A test's pool: the fixture's `options`, and `wrap`, which changes the tracker the pool is given. */
type Setup = Readonly<{ options?: FixtureOptions; wrap?: (tracker: TicketSource) => TicketSource }>;

/** The lines holding `words` that `act` wrote to the board's log. */
async function logged(words: string, act: () => Promise<void>): Promise<string[]> {
  const { write } = process.stderr;
  try {
    return await linesWritten(words, act);
  } finally {
    process.stderr.write = write;
  }
}

/** Replace the board's log with a list for as long as `act` runs, and give its lines holding `words`. The caller puts the log back. */
async function linesWritten(words: string, act: () => Promise<void>): Promise<string[]> {
  const written: string[] = [];
  process.stderr.write = ((line: string) => written.push(line) > 0) as typeof process.stderr.write;
  await act();
  return written.filter((line) => line.includes(words));
}

test("HEY-312: a ticket raised to urgent while it waits takes the next free slot", async () => {
  const made = onOneSlot(["NBF-1", "NBF-2", "NBF-3"]);
  await made.tick();
  assert.deepEqual(made.running(), ["NBF-1"]);
  made.tracker.setPriority("NBF-3", URGENT);
  const said = await logged("priority changed", async () => {
    await made.pool.refreshTracker();
    await made.pool.refreshTracker();
  });
  assert.deepEqual(said, ["ticket:serve: NBF-3: its ticket's priority changed in the tracker from no priority to urgent\n"]);
  made.free("NBF-1");
  await made.tick();
  assert.deepEqual(made.running(), ["NBF-3"]);
});

test("HEY-312: a ticket lowered while it waits gives up its place", async () => {
  const made = onOneSlot(["NBF-1", "NBF-2", "NBF-3"]);
  await made.tick();
  made.tracker.setPriority("NBF-2", URGENT);
  made.tracker.setPriority("NBF-3", HIGH);
  await made.pool.refreshTracker();
  made.tracker.setPriority("NBF-2", LOW);
  await made.pool.refreshTracker();
  made.free("NBF-1");
  await made.tick();
  assert.deepEqual(made.running(), ["NBF-3"]);
});

test("HEY-312: a queued feedback round follows its ticket's priority, and nothing else of the ticket", async () => {
  const made = onOneSlot(["NBF-1", "NBF-2"]);
  await made.tick();
  made.change("NBF-2", { review: [PULL], feedback: "rename it", briefedAgainst: ticketReadOf({ description: "" }, 0) });
  made.tracker.setPriority("NBF-2", URGENT);
  await made.tracker.updateTicketText!("NBF-2", { description: "Another text." });
  const { queuedAt } = made.entry("NBF-2");
  await made.pool.refreshTracker();
  const round = made.entry("NBF-2");
  assert.equal(round.ticket.priority, URGENT);
  assert.deepEqual([round.ticket.description, round.ticketChange, round.decisions, round.queuedAt], ["", undefined, undefined, queuedAt]);
  assert.match(startPlaces(made.store.get(), 100).get("NBF-2")?.reason ?? "", /^urgent, a feedback round/);
});

test("HEY-312: a run raised during its planning keeps its planner's slot", async () => {
  const made = onOneSlot(["NBF-1", "NBF-2"], { options: { planFirst: ["NBF-1"], tickets: PLANNER } });
  await made.tick();
  assert.deepEqual(made.running(), ["NBF-1"]);
  made.tracker.setPriority("NBF-1", URGENT);
  made.tracker.setPriority("NBF-2", HIGH);
  await made.pool.refreshTracker();
  assert.equal(priorityOf(made, "NBF-1"), URGENT);
  const dir = ticketDir(made.settings, "NBF-1");
  writeFileSync(join(dir, "plan", "NBF-1-0001-plan-fit.md"), "# Fit\n");
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "planned" }));
  made.status.set("t-nbf-1", "idle");
  const kept = await logged("a slot is kept for an urgent run that was just planned", async () => {
    await made.tick();
    await made.tick();
  });
  assert.equal(kept.length, 1);
  assert.deepEqual([made.running(), made.entry("NBF-1").planned], [["NBF-1"], true]);
});

/** The priority the run of `key` on the queue of `made` has for its ticket. */
const priorityOf = (made: ReturnType<typeof onOneSlot>, key: string): number => made.entry(key).ticket.priority;

/** A refresh on a tracker whose `texts` is `texts` leaves a queued run's ticket as it was. */
async function assertKeepsTicket(texts: NonNullable<TicketSource["texts"]>): Promise<void> {
  const made = onOneSlot(["NBF-1", "NBF-2"], { wrap: (tracker) => ({ ...tracker, texts }) });
  await made.tick();
  const before = made.entry("NBF-2").ticket;
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-2").ticket, before);
}

/** A pool of `keys` on one slot over a fake tracker that holds them, set up as `setup` says. */
function onOneSlot(keys: readonly string[], setup: Setup = {}) {
  const { options = {}, wrap = (given: TicketSource) => given } = setup;
  const tracker = createFakeTracker(keys.map((key) => fakeTicket(key, { team: "NBF", description: "" })));
  const made = poolFixture({ keys, max: 1, source: wrap(tracker), ...options });
  const change = (key: string, over: Partial<Entry>) => {
    const queue = made.store.get();
    made.store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, ...over } : entry)) });
  };
  const tick = async () => {
    await made.pool.tick();
    await settled();
  };
  const running = () => made.store.get().entries.filter(({ phase }) => phase === "running").map(({ ticket }) => ticket.key);
  const free = (key: string) => change(key, { phase: "finished", finishedAt: 100 });
  return { ...made, tracker, change, tick, running, free };
}

test("HEY-312: a tracker that gives no priority, has no such ticket or fails the read changes nothing", async () => {
  await assertKeepsTicket(async () => new Map([["NBF-2", { description: "", updatedAt: "2026-12-23T00:00:00.000Z" }]]));
  await assertKeepsTicket(async () => new Map());
  await assertKeepsTicket(async () => {
    throw new Error("the tracker is down");
  });
});

test("HEY-312: a ticket that cannot be read does not stop the watched runs' tickets being read", async () => {
  const asked: string[][] = [];
  const made = onOneSlot(["NBF-1", "NBF-2"], {
    wrap: (tracker) => ({ ...tracker, texts: async (keys) => {
      asked.push([...keys]);
      if (keys.includes("NBF-2")) throw new Error("NBF-2 is refused");
      return tracker.texts!(keys);
    } }),
  });
  made.change("NBF-1", { phase: "running", briefedAgainst: ticketReadOf({ description: "" }, 0) });
  made.tracker.setPriority("NBF-1", URGENT);
  const said = await logged("could not be read", () => made.pool.refreshTracker());
  assert.equal(said.length, 1);
  assert.deepEqual([asked, priorityOf(made, "NBF-1")], [[["NBF-1", "NBF-2"], ["NBF-1"]], URGENT]);
});

test("HEY-312: a read the tracker fails is said in the board's log", async () => {
  const made = onOneSlot(["NBF-1"], { wrap: (tracker) => ({ ...tracker, texts: async () => {
    throw new Error("the tracker is down");
  } }) });
  made.change("NBF-1", { phase: "running", briefedAgainst: ticketReadOf({ description: "" }, 0) });
  const said = await logged("could not be followed", () => made.pool.refreshTracker());
  assert.deepEqual(said, ["ticket:serve: the tickets' texts and priorities could not be followed, and are asked for again at the next refresh: the tracker is down\n"]);
});

test("HEY-312: a finished run is not asked about for its priority", async () => {
  const asked: string[][] = [];
  const made = onOneSlot(["NBF-1", "NBF-2"], {
    wrap: (tracker) => ({ ...tracker, texts: (keys) => {
      asked.push([...keys]);
      return tracker.texts!(keys);
    } }),
  });
  made.free("NBF-1");
  await made.pool.refreshTracker();
  assert.deepEqual(asked, [["NBF-2"]]);
});

/** What a tracker read of NBF-1 gives, with `over` added. */
const readOf = (over: Partial<TicketText> = {}): ReadonlyMap<string, TicketText> => new Map([["NBF-1", { description: "", updatedAt: "", ...over }]]);

test("HEY-312: the queue is the same object when no priority changed", () => {
  const queue = onOneSlot(["NBF-1"]).store.get();
  const unchanged = [readOf(), readOf({ priority: NONE }), new Map<string, TicketText>()].map((texts) => withTicketPriorities(queue, texts));
  assert.deepEqual(unchanged.map((result) => [result.queue === queue, result.changes]), [[true, []], [true, []], [true, []]]);
  assert.deepEqual(withTicketPriorities(queue, readOf({ priority: HIGH })).changes, [{ key: "NBF-1", from: NONE, to: HIGH }]);
});
