// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker and the clock are stubs; nothing reaches Linear or GitHub
/** HEY-263: a dead blocker is listed after 30 minutes, in the session's lane, and goes once it moves. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { READ_EVERY_MS } from "../unblocked/detect.ts";
import { syncUnblocked } from "../unblocked/sweep.ts";
import { blocker, finishedAs, LABEL, queueOf, runOf, T0, ticketOf, waiting } from "./fixtures.test.support.ts";
import { READS_PER_PASS, DEAD_AFTER_MS } from "./sweep.ts";
import type { BoardGiven } from "./sweep.types.ts";

type Board = ReturnType<typeof board>;

const sync = (made: Board): Promise<string[]> => logged(() => syncUnblocked(made.ctx));

/**
 * A board holding `entries`, whose tracker has the tickets given and fails every read while `world.down`.
 * @param entries the board's runs
 * @param given what the tracker has, the state directory and the ticket label
 * @param given.tickets what the tracker has
 * @param given.stateDir the state directory, a new one unless a test restarts the board in one
 * @param given.label the instance's ticket label, or null for none
 */
function board(entries: Entry[], given: BoardGiven = {}) {
  const stateDirectory = given.stateDir ?? temporaryDirectory("dead-blockers-");
  const tickets = given.tickets ?? [ticketOf("B-1")];
  const world = { queue: queueOf(...entries), tickets: new Map(tickets.map((ticket) => [ticket.key, ticket])), now: T0, down: false, reads: 0 };
  const read = async (key: string) => {
    if (world.down) throw new Error("tracker down");
    world.reads += 1;
    return world.tickets.get(key) ?? null;
  };
  const context = {
    settings: { stateDir: stateDirectory, takenStates: [], instance: "inst", providers: { blocks: { tracker: { settings: { ticketLabel: { value: given.label === undefined ? LABEL : given.label } } } } } },
    source: { read, labelled: async () => [], blockers: async () => new Map(), pullStates: async () => new Map(), claims: async () => new Map() },
    store: { get: () => world.queue, set: () => {} },
    now: () => world.now,
    deps: {},
  } as unknown as PoolContext;
  return { ctx: context, world, stateDir: stateDirectory, signals: () => loadSignals(stateDirectory), advance: (ms: number) => { world.now += ms; }, holds: (...next: Entry[]) => { world.queue = queueOf(...next); } };
}

const keys = (made: Board) => made.signals().map(({ key }) => key);

/**
 * Sync, move past the 30 minutes and sync again, so a dead blocker is listed.
 * @param made the board
 */
async function listed(made: Board): Promise<void> {
  await sync(made);
  made.advance(DEAD_AFTER_MS + 1);
  await sync(made);
}

test("HEY-263: two tickets behind one Backlog blocker with no run: no item at 30 minutes, one item just after, in the watching lane", async () => {
  const made = board([waiting("A-1", "B-1"), waiting("A-2", "B-1")]);
  await sync(made);
  made.advance(DEAD_AFTER_MS);
  await sync(made);
  assert.deepEqual(made.signals(), [], "exactly 30 minutes");
  made.advance(1);
  await sync(made);
  assert.deepEqual(made.signals(), [{ kind: "long-wait", key: "B-1", since: T0, target: "dead-blocker:B-1", reason: "A-1 and A-2 wait on B-1, which nobody is working on: it is Backlog with no run on the board",
    act: 'queue(keys: ["B-1"]) starts it; or unlink(key: "B-1", other: "A-1", kind: "blocks", reason: "<why>", confirm: true) and unlink(key: "B-1", other: "A-2", kind: "blocks", reason: "<why>", confirm: true) removes the wait; or set_state(key: "B-1", state: "<Done or Canceled>", reason: "<why>", confirm: true) closes it' }]);
  const [item] = attentionItems({ asks: [], queue: { entries: [] } as never, health: null, signals: made.signals() }, made.world.now);
  assert.deepEqual([item.kind, item.lane], ["long-wait", "watching"]);
});

test("HEY-263: a blocker finished as checked while the tracker is not done says its outcome", async () => {
  const run = finishedAs("B-1", { kind: "checked", reason: "GATE NOT RUN\nmore" });
  const made = board([runOf("A-1", "queued", { blockers: [blocker("B-1", "unstarted", "Planned")] }), run]);
  await listed(made);
  const [signal] = made.signals();
  assert.equal(signal.reason, "A-1 waits on B-1, which nobody is working on: its run finished as checked without a merge (GATE NOT RUN), and the tracker says Planned");
  assert.match(signal.act, /^dismiss\(key: "B-1", confirm: true\) then queue\(keys: \["B-1"\]\)/);
  assert.equal(made.world.reads, 0, "a blocker on the board is not read");
});

/** How the blocker moves, as what the board holds afterwards. */
const MOVES: Readonly<Record<string, Entry[]>> = {
  queued: [waiting("A-1", "B-1"), runOf("B-1", "queued")],
  closed: [runOf("A-1", "queued", { blockers: [blocker("B-1", "completed", "Done")] })],
  unlinked: [runOf("A-1", "queued", { blockers: [] })],
};

for (const [name, after] of Object.entries(MOVES)) {
  test(`HEY-263: the item goes at the next pass once the blocker is ${name}, and one that dies again waits 30 minutes afresh`, async () => {
    const made = board([waiting("A-1", "B-1")]);
    await listed(made);
    assert.deepEqual(keys(made), ["B-1"]);
    made.holds(...after);
    await sync(made);
    assert.deepEqual(keys(made), []);
    made.holds(waiting("A-1", "B-1"));
    await sync(made);
    assert.deepEqual(keys(made), [], "a new 30 minutes");
  });
}

test("HEY-263: the time a blocker was first seen dead survives a restart", async () => {
  const before = board([waiting("A-1", "B-1")]);
  await sync(before);
  const after = board([waiting("A-1", "B-1")], { stateDir: before.stateDir });
  after.advance(DEAD_AFTER_MS + 1);
  await sync(after);
  assert.deepEqual(after.signals().map(({ since }) => since), [T0]);
});

test("HEY-263: a tracker that cannot be read keeps the last list and is said once, and a blocker is read again after five minutes", async () => {
  const made = board([waiting("A-1", "B-1")]);
  await listed(made);
  const reads = made.world.reads;
  await sync(made);
  assert.equal(made.world.reads, reads, "the answer is kept");
  made.world.down = true;
  made.advance(READ_EVERY_MS);
  const first = await sync(made);
  made.world.down = false;
  made.advance(READ_EVERY_MS - 1);
  await sync(made);
  assert.equal(made.world.reads, reads, "not asked again within five minutes of a failure");
  made.world.down = true;
  made.advance(1);
  const second = await sync(made);
  assert.deepEqual(keys(made), ["B-1"]);
  assert.deepEqual([first, second].map((lines) => lines.filter((line) => line.includes("tracker down")).length), [1, 0]);
});

test("HEY-263: a board with no ticket label still lists a dead blocker", async () => {
  const made = board([waiting("A-1", "B-1")], { label: null });
  await listed(made);
  assert.deepEqual(keys(made), ["B-1"]);
});

test("HEY-263: a pass reads at most 50 tickets, and the rest in a later one", async () => {
  const blockers = Array.from({ length: READS_PER_PASS + 1 }, (_, n) => `B-${n}`);
  const made = board([waiting("A-1", ...blockers)], { tickets: blockers.map((key) => ticketOf(key)) });
  await sync(made);
  assert.equal(made.world.reads, READS_PER_PASS);
  await sync(made);
  assert.equal(made.world.reads, READS_PER_PASS + 1);
});
