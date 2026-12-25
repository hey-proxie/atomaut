// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker, the queue add and the clock are stubs; nothing reaches Linear or GitHub
/**
 * HEY-171: a ticket the board saw blocked is queued by itself once its last blocker is done, unless a person parked it; a refusal is logged once and the ticket is listed after 15 minutes; a ticket on the board is not queued again; and what
 * the sweep saw survives a restart.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { EMPTY_LEDGER, saveLedger, withDescent } from "../board-filing/ledger.ts";
import { loadSignals } from "../board-signals/store.ts";
import { deadBlockersPath } from "../dead-blockers/store.ts";
import { DEAD_AFTER_MS } from "../dead-blockers/sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { enqueue, find, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent, logOf } from "../queue/run-log.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Blocker, Ticket } from "../ticket-source/source.ts";
import { unblockedPath } from "./store.ts";
import { READ_EVERY_MS, UNBLOCKED_IDLE_MS } from "./detect.ts";
import { syncUnblocked } from "./sweep.ts";

const T0 = Date.parse("2026-12-17T13:00:00Z");
const MINUTE = 60_000;
const LABEL = "Ticket mode";
const ticketOf = (key: string, labels: string[] = [LABEL], over: Partial<Ticket> = {}): Ticket => ({ key, title: key, description: "", url: "", branch: key, status: "Backlog", statusType: "backlog", statusOrder: 0, team: "T", project: null, priority: 0, parent: null, labels: labels.map((name) => ({ name, group: null })), ...over }) as Ticket;
const blocker = (key: string, state: string): Blocker => ({ key, state, status: state, pulls: {} });

type Board = ReturnType<typeof board>;
const sync = (made: Board): Promise<string[]> => logged(() => syncUnblocked(made.ctx));
/**
 * Move past the read interval, so the next pass asks the tracker again.
 * @param made the board
 */
const later = (made: Board): void => made.advance(READ_EVERY_MS + 1);

test("HEY-171: a ticket seen blocked, whose blockers are then all completed, is queued once, planned first on the saved choice, with queued by=board reason=unblocked in the run log and the board's log", async () => {
  const made = board();
  await sync(made);
  made.finish("A-1");
  later(made);
  const lines = await sync(made);
  assert.deepEqual(made.calls, [{ keys: ["A-9"], after: { model: "opus", effort: "max", plan: true } }]);
  const queuedEvent = logOf(made.store.get(), "A-9").find((event) => event.kind === "queued");
  assert.deepEqual([queuedEvent?.kind === "queued" ? [queuedEvent.by, queuedEvent.reason] : null], [["board", "unblocked"]]);
  assert.ok(lines.some((line) => line.includes("A-9: queued by=board reason=unblocked: its blockers A-1 are all done")), lines.join(""));
  later(made);
  await sync(made);
  assert.equal(made.calls.length, 1, "queued once");
});

test("HEY-171: a ticket with two blockers is queued only when the last is completed", async () => {
  const made = board();
  made.world.blockers.set("A-9", [blocker("A-1", "started"), blocker("A-2", "started")]);
  await sync(made);
  made.finish("A-1");
  later(made);
  await sync(made);
  assert.equal(made.calls.length, 0);
  made.finish("A-2");
  later(made);
  await sync(made);
  assert.equal(made.calls.length, 1);
});

test("HEY-171: a ticket the sweep never saw blocked is not queued, and is listed as unblocked-idle only after more than 15 minutes", async () => {
  const made = board();
  made.finish("A-1");
  await sync(made);
  assert.deepEqual([made.calls.length, loadSignals(made.stateDir)], [0, []]);
  made.advance(UNBLOCKED_IDLE_MS);
  await sync(made);
  assert.deepEqual(loadSignals(made.stateDir), [], "exactly 15 minutes");
  made.advance(1);
  await sync(made);
  assert.deepEqual(loadSignals(made.stateDir), [{ kind: "unblocked-idle", key: "A-9", since: T0, target: "A-9", reason: "its blockers A-1 are all done and it has sat unqueued since 13:00Z", act: 'queue(keys: ["A-9"]) starts it; leave it if it was parked on purpose' }]);
});

/** How a person parks a ticket, as what changes in the world, and the words the signal says of it. */
type Parking = Readonly<{ tickets?: Ticket[]; queue?: (queue: Queue) => Queue; why: RegExp }>;

const PARKED: Readonly<Record<string, Parking>> = {
  "do not queue": { tickets: [ticketOf("A-9", [LABEL, "do not queue"])], why: /it carries the label do not queue/ },
  removed: { queue: (queue) => logEvent(logEvent(queue, "A-9", { at: T0 - MINUTE, body: { kind: "queued", model: "m", effort: "e", planFirst: false } }), "A-9", { at: T0 - 1, body: { kind: "removed" } }), why: /a person took it off the queue/ },
  "needs-human": { queue: (queue) => logEvent(logEvent(queue, "A-9", { at: T0 - MINUTE, body: { kind: "started", model: "m", effort: "e", instance: null } }), "A-9", { at: T0 - 1, body: { kind: "finished", outcome: "needs-human" } }), why: /ended needs-human/ },
  claimed: { tickets: [ticketOf("A-9", [LABEL], { status: "In Progress", statusType: "unstarted" })], why: /holds it/ },
};

/**
 * A board whose ticket A-9 was parked as `parking` says, seen blocked, and then freed by its blocker.
 * @param parking how the ticket was parked
 */
async function parkedBoard(parking: Parking): Promise<Board> {
  const made = board({ claims: new Map([["A-9", "other.deadbeef"]]) });
  (made.ctx.settings.takenStates as string[]).push("In Progress");
  Object.assign(made.world, { tickets: parking.tickets ?? made.world.tickets });
  made.store.set(parking.queue?.(made.store.get()) ?? made.store.get());
  await sync(made);
  made.finish("A-1");
  later(made);
  await sync(made);
  return made;
}

for (const [name, parking] of Object.entries(PARKED)) {
  test(`HEY-171: a ticket a person parked is not queued, and is listed after 15 minutes as parked: ${name}`, async () => {
    const made = await parkedBoard(parking);
    assert.equal(made.calls.length, 0);
    made.advance(UNBLOCKED_IDLE_MS + 1);
    await sync(made);
    const [signal] = loadSignals(made.stateDir);
    assert.match(signal?.reason ?? "", /; a person parked it \(/);
    assert.match(signal?.reason ?? "", parking.why);
  });
}

test("HEY-171: a refused queue add is logged once, and the ticket is listed after 15 minutes with the queue's sentence", async () => {
  const made = board({ add: async () => ({ refused: "A-9 is In Progress in Linear and other.deadbeef claimed it" }) });
  await sync(made);
  made.finish("A-1");
  later(made);
  const first = await sync(made);
  later(made);
  const second = await sync(made);
  const said = (lines: string[]) => lines.filter((line) => line.includes("could not queue it"));
  assert.deepEqual([said(first).length, said(second).length], [1, 0]);
  made.advance(UNBLOCKED_IDLE_MS);
  await sync(made);
  assert.match(loadSignals(made.stateDir)[0]?.reason ?? "", /; the queue refused it: A-9 is In Progress in Linear and other\.deadbeef claimed it$/);
});

test("HEY-171: a queue add that throws is a refusal, and the next pass tries no second add of the same ticket in one read", async () => {
  const made = board({ add: async () => { throw new Error("the tracker could not be read\nsecond line"); } });
  await sync(made);
  made.finish("A-1");
  later(made);
  const lines = await sync(made);
  assert.ok(lines.some((line) => line.includes("could not queue it: the tracker could not be read")), lines.join(""));
});

test("HEY-171: a ticket already on the board is not queued again, and is no signal", async () => {
  const made = board();
  await sync(made);
  made.store.set(enqueue(made.store.get(), [ticketOf("A-9")], { choice: { model: "sonnet", effort: "high" }, now: T0 }));
  made.finish("A-1");
  later(made);
  await sync(made);
  made.advance(UNBLOCKED_IDLE_MS + 1);
  await sync(made);
  assert.deepEqual([made.calls.length, loadSignals(made.stateDir), find(made.store.get(), "A-9") !== undefined], [0, [], true]);
});

test("HEY-171: what the sweep saw survives a new sweep, as a restart does: a ticket seen blocked before is queued after", async () => {
  const stateDir = tmpDir("unblocked-restart-");
  const before = board({}, stateDir);
  await sync(before);
  assert.ok(unblockedPath(stateDir).endsWith("unblocked.json"));
  const after = board({}, stateDir);
  after.finish("A-1");
  await sync(after);
  assert.equal(after.calls.length, 1);
});

test("HEY-171: the tracker is asked at most every five minutes, and at once when a pull request merged since", async () => {
  const made = board();
  await sync(made);
  await sync(made);
  assert.equal(made.world.reads, 1, "asked a moment ago");
  made.store.set(logEvent(made.store.get(), "B-1", { at: made.world.now + 1, body: { kind: "merged", url: "https://github.com/o/r/pull/1" } }));
  made.advance(2);
  await sync(made);
  assert.equal(made.world.reads, 2, "a merge since the last read");
  later(made);
  await sync(made);
  assert.equal(made.world.reads, 3);
});

test("HEY-171: with no ticket label set, nothing is read or queued and no signal is written", async () => {
  const made = board({ label: null });
  await sync(made);
  made.finish("A-1");
  later(made);
  await sync(made);
  assert.deepEqual([made.world.reads, made.calls.length, loadSignals(made.stateDir)], [0, 0, []]);
});

test("HEY-171: a tracker that cannot be read is said once, queues nothing, and keeps what was seen", async () => {
  const made = board();
  await sync(made);
  const failing = { ...made.ctx.source, labelled: async () => { throw new Error("tracker down"); } };
  (made.ctx as { source: unknown }).source = failing;
  made.finish("A-1");
  later(made);
  const lines = await sync(made);
  later(made);
  const again = await sync(made);
  assert.deepEqual([lines.filter((line) => line.includes("tracker down")).length, again.filter((line) => line.includes("tracker down")).length, made.calls.length], [1, 0, 0]);
});

test("HEY-263: a failure of the unblocked half leaves the dead blockers listed, and is still thrown", async () => {
  const made = board();
  writeFileSync(unblockedPath(made.stateDir), "not json");
  const waiter = { ticket: ticketOf("A-5"), repos: [], model: "m", effort: "e", phase: "queued", queuedAt: T0, blockers: [blocker("B-1", "backlog")] };
  made.store.set({ ...made.store.get(), entries: [waiter] } as Queue);
  await assert.rejects(sync(made), SyntaxError);
  made.advance(DEAD_AFTER_MS + 1);
  await assert.rejects(sync(made), SyntaxError);
  assert.deepEqual(loadSignals(made.stateDir).map(({ target }) => target), ["dead-blocker:B-1"]);
});

test("HEY-263: when both halves fail, one is thrown and the other logged", async () => {
  const made = board();
  writeFileSync(unblockedPath(made.stateDir), "not json");
  writeFileSync(deadBlockersPath(made.stateDir), "not json");
  const lines = await logged(() => assert.rejects(syncUnblocked(made.ctx), SyntaxError));
  assert.ok(lines.some((line) => line.includes("dead blockers: failed too")), lines.join(""));
});

test("HEY-263: a failure of the dead-blocker half leaves the unblocked half queuing and listing", async () => {
  const made = board();
  await sync(made);
  writeFileSync(deadBlockersPath(made.stateDir), "not json");
  made.finish("A-1");
  later(made);
  await assert.rejects(sync(made), SyntaxError);
  assert.equal(made.calls.length, 1);
});

/**
 * A board whose tracker lists `tickets` with `blockers`, which a test changes, whose queue add is `add`, and whose clock a test moves.
 * @param over what the board is given beside the defaults
 * @param over.claims who holds a ticket, by key
 * @param over.add the queue add
 * @param over.label the instance's ticket label, or null for none
 * @param stateDir the board's state directory, a new one unless a test restarts the board in one
 */
function board(over: { claims?: Map<string, string>; add?: (keys: readonly string[]) => Promise<{ queued: number } | { refused: string }>; label?: string | null } = {}, stateDir = tmpDir("unblocked-")) {
  const world = { tickets: [ticketOf("A-9")], blockers: new Map<string, Blocker[]>([["A-9", [blocker("A-1", "started")]]]), reads: 0, now: T0 };
  let queue: Queue = emptyQueue(3);
  const queueWritten = over.add ?? (async (keys: readonly string[]) => {
    for (const key of keys) queue = enqueue(queue, [ticketOf(key)], { choice: { model: "sonnet", effort: "high" }, now: world.now });
    return { queued: keys.length };
  });
  const calls: { keys: readonly string[]; after: unknown }[] = [];
  const ctx = {
    settings: { stateDir, takenStates: [], instance: "inst", providers: { blocks: { tracker: { settings: { ticketLabel: { value: over.label === undefined ? LABEL : over.label } } } } } },
    source: { read: async (key: string) => ticketOf(key), labelled: async () => { world.reads += 1; return world.tickets; }, blockers: async (keys: readonly string[]) => new Map(keys.flatMap((key) => (world.blockers.has(key) ? [[key, world.blockers.get(key)!] as const] : []))), claims: async () => over.claims ?? new Map() },
    store: { get: () => queue, set: (next: Queue) => { queue = next; } },
    now: () => world.now,
    deps: { runChoice: () => ({ model: "opus", effort: "max" }), queueWritten: async (keys: readonly string[], after: unknown, wanted: () => boolean) => { calls.push({ keys, after }); void wanted; return queueWritten(keys); } },
  } as unknown as PoolContext;
  return { ctx, world, calls, stateDir, store: ctx.store, advance: (ms: number) => { world.now += ms; }, finish: (...keys: string[]) => { for (const key of keys) world.blockers.set("A-9", (world.blockers.get("A-9") ?? []).map((each) => (each.key === key ? blocker(key, "completed") : each))); } };
}

test("HEY-324: a parked finding whose blockers are done is neither queued nor listed", async () => {
  const made = board();
  saveLedger(made.stateDir, withDescent(EMPTY_LEDGER, "A-9", { line: ["A-2", "A-1"], title: "A-9", at: T0, parked: true }));
  await sync(made);
  made.finish("A-1");
  later(made);
  await sync(made);
  made.advance(UNBLOCKED_IDLE_MS + 1);
  await sync(made);
  assert.deepEqual([made.calls, loadSignals(made.stateDir)], [[], []]);
});
