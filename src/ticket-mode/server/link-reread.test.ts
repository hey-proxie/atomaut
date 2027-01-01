/** HEY-588: a `blocks` link the `link` and `unlink` tools write is known to the board at once. Every case runs the real tools over the board's real routes and a real pool, on a clock that moves only where the case says so. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { beforeRemoval, temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { BoardRefusalError } from "../../mcp/board/board-client.ts";
import type { BoardClient, ErrorBody } from "../../mcp/board/board-client.types.ts";
import { trackerTools } from "../../mcp/tickets/tracker-tools.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Blocker } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { deferred } from "../accepted-writes/deferred.ts";
import type { Deferred } from "../accepted-writes/deferred.types.ts";
import { until } from "../accepted-writes/until.test.support.ts";
import type { createPool } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { noteLinkWritten, watchLinkWrites } from "../pool-start/link-watch.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { recordLinkWritten } from "../queue/waits/queue-start-reads.ts";
import { emptyQueue, saveQueue } from "../queue-store/queue.ts";
import { createBoard } from "../server.ts";
import { testNoSaveIsLate } from "./late-save/no-late-save.test.support.ts";
import type { TrackerState } from "./link-reread.types.ts";

const keysOf = (blockers: readonly Blocker[] | undefined) => blockers?.map(({ key }) => key);
const failing = async (): Promise<never> => { throw new Error("Linear answered 500\nand more"); };

/** A board on which A11-2 is queued and held by A11-1, as a first pass has read it. */
async function heldBoard() {
  const made = await linkBoard({ blocked: true });
  await made.pass();
  assert.deepEqual([made.entry().phase, keysOf(made.entry().blockers)], ["queued", ["A11-1"]], "POSITIVE CONTROL: the run is held by its blocker");
  made.state.reads.length = 0;
  return made;
}

/**
 * A board whose real pool holds the queued run A11-2, over the fake tracker, where A11-1 blocks it when `blocked` says so. `read` stands in for the tracker's read of the blockers while a case sets it, and `reads` counts them.
 * What the queue still has to save is saved before the case's folder goes, since a save by timer after that would leave a folder behind.
 * @param options how the board starts
 * @param options.blocked whether A11-1 blocks A11-2 from the start
 * @param options.slots how many runs may be held at once
 */
async function linkBoard({ blocked = false, slots = 1 } = {}) {
  const tracker = createFakeTracker([fakeTicket("A11-1"), fakeTicket("A11-2"), fakeTicket("A11-3")]);
  if (blocked) await tracker.link("A11-1", "A11-2", "blocks");
  const real = present(tracker.blockers, "the fake's read of blockers").bind(tracker);
  const state: TrackerState = { read: real as TrackerState["read"], reads: [], unlinks: 0, now: 100 };
  const source = Object.assign(tracker, {
    blockers: (keys: readonly string[]) => { state.reads.push([...keys]); return state.read(keys); },
    unlink: ((remove) => (...asked: Parameters<typeof remove>) => { state.unlinks += 1; return remove(...asked); })(present(tracker.unlink, "the fake's unlink").bind(tracker)),
  }) as TicketSource & typeof tracker;
  const made = poolFixture({ keys: [], source, now: () => state.now });
  const directory = temporaryDirectory("link-reread-");
  const queuePath = join(directory, "queue.json");
  const queued: Queue = enqueue(emptyQueue(slots), [fakeTicket("A11-2")], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  saveQueue(queuePath, resumeQueue(queued));
  const board = createBoard({ settings: made.settings, source, codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath, choicePath: join(directory, "choice.json"), poolDeps: made.deps({}), now: () => state.now });
  beforeRemoval(async () => { board.store.flush(); });
  const entry = (key = "A11-2") => present(board.store.get().entries.find((each) => each.ticket.key === key), `the entry of ${key}`);
  const pool = board.pool as ReturnType<typeof createPool>;
  const settled = async () => {
    do await Promise.all([pool.startReadsSettled(), pool.workSettled()]);
    while (pool.workNames().length > 0);
  };
  const pass = async () => { await pool.tick(); await settled(); };
  const answers: [number, unknown][] = [];
  const client: BoardClient = {
    read: async () => { throw new Error("no tool of these reads"); },
    send: async (path, body) => {
      const [status, said] = await board.api("POST", path, { body });
      answers.push([status, said]);
      if (status >= 400) throw new BoardRefusalError(status, String((said as ErrorBody).error));
      return said;
    },
  };
  const call = (name: "link" | "unlink", over: Record<string, unknown> = {}) => present(trackerTools({ board: client }).find((tool) => tool.name === name), `the tool ${name}`)
    .call({ key: "A11-1", other: "A11-2", kind: "blocks", reason: "a case", confirm: true, ...over });
  const holdNextRead = (release: Deferred<void>): void => {
    const { read } = state;
    state.read = async (keys) => {
      state.read = read;
      const found = await read(keys);
      await release.promise;
      return found;
    };
  };
  return { board, pool, holdNextRead, state, entry, pass, settled, call, answers, tracker };
}

/** A board with no free slot on which A11-2 is queued and read as blocked by nothing. */
async function unblockedBoard() {
  const made = await linkBoard({ slots: 0 });
  await made.pass();
  assert.deepEqual([made.entry().phase, made.entry().blockers], ["queued", []], "POSITIVE CONTROL: the run waits for a slot only");
  made.state.reads.length = 0;
  return made;
}

type LinkBoard = Awaited<ReturnType<typeof linkBoard>>;

/** Give the queue of `board` a slot, so the next pass may start the run. */
function giveSlot({ board }: LinkBoard): void {
  board.store.set({ ...board.store.get(), max: 1 });
}

test("HEY-588: once unlink succeeds the queued ticket holds no blocker and starts, with the clock not moved", async () => {
  const { entry, call, settled, state } = await heldBoard();
  const answer = await call("unlink");
  await settled();
  assert.equal(answer.text, "removed: A11-1 blocks A11-2; recorded the decision");
  assert.deepEqual([entry().blockers, entry().phase, state.now], [[], "running", 100]);
});

test("HEY-588: link of a new blocker keeps a queued ticket from starting, with the clock not moved", async () => {
  const made = await unblockedBoard();
  const answer = await made.call("link");
  giveSlot(made);
  await made.pass();
  assert.equal(answer.text, "A11-1 blocks A11-2; recorded the decision");
  assert.deepEqual([made.entry().phase, keysOf(made.entry().blockers), made.state.now], ["queued", ["A11-1"], 100]);
});

test("HEY-588: when the read fails after the link was removed, the answer says the link is gone and that the blockers could not be read again", async () => {
  const { entry, call, answers, state } = await heldBoard();
  state.read = failing;
  const answer = await call("unlink");
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text: "removed: A11-1 blocks A11-2; recorded the decision; the board could not read A11-2's blockers again (Linear answered 500): it asks again at 00:00Z, and A11-2 does not start before that read", isError: undefined });
  assert.deepEqual([answers[0][0], state.unlinks, entry().blockers, entry().phase], [200, 1, [], "queued"]);
});

test("HEY-588: after a failed read the run starts once the clock passes the retry time and the tracker answers", async () => {
  const { entry, call, pass, state } = await heldBoard();
  const { read } = state;
  state.read = failing;
  await call("unlink");
  state.read = read;
  await pass();
  assert.equal(entry().phase, "queued", "the retry is not due yet");
  state.now += 25_000;
  await pass();
  assert.equal(entry().phase, "running");
});

test("HEY-588: a pass that runs while the read after link is still out does not start the run", async () => {
  const made = await unblockedBoard();
  const { state, entry, pool } = made;
  const release = deferred();
  made.holdNextRead(release);
  const linking = made.call("link");
  await until(() => state.reads.length === 1);
  giveSlot(made);
  await pool.tick();
  assert.deepEqual([entry().phase, state.reads.length], ["queued", 1], "held, and not read a second time");
  release.resolve();
  await linking;
  await made.settled();
  assert.equal(entry().phase, "queued");
});

test("HEY-588: a read asked before the unlink that answers after it leaves the entry with no blocker", async () => {
  const made = await heldBoard();
  const { state, entry, call, pool, settled } = made;
  const release = deferred();
  made.holdNextRead(release);
  const refresh = pool.refreshTracker();
  await until(() => state.reads.length === 1);
  await call("unlink");
  release.resolve();
  await refresh;
  await settled();
  assert.deepEqual([entry().blockers, entry().phase], [[], "running"]);
});

test("HEY-588: a read asked before a link that answers after it starts no run on what it says, not even before it is read again", async () => {
  const made = await unblockedBoard();
  const { state, entry, pool, settled } = made;
  const [old, repeat] = [deferred(), deferred()];
  made.holdNextRead(old);
  const refresh = pool.refreshTracker();
  await until(() => state.reads.length === 1);
  await made.call("link");
  made.holdNextRead(repeat);
  old.resolve();
  await until(() => state.reads.length === 3);
  giveSlot(made);
  await pool.tick();
  assert.equal(entry().phase, "queued");
  repeat.resolve();
  await refresh;
  await settled();
  assert.deepEqual([entry().phase, keysOf(entry().blockers)], ["queued", ["A11-1"]]);
});

testEach("HEY-588: related and duplicate cause no read, and neither does a ticket that is not queued", [
  { name: "a related link", tool: "link", over: { kind: "related" } },
  { name: "a duplicate link", tool: "link", over: { kind: "duplicate" } },
  { name: "a related unlink", tool: "unlink", over: { kind: "related" } },
  { name: "a ticket with no queued run", tool: "link", over: { other: "A11-3" } },
] as const, async ({ tool, over }) => {
  const { call, state, answers } = await heldBoard();
  await call(tool, over);
  assert.deepEqual([state.reads, answers[0][0], "blockersUnread" in (answers[0][1] as object)], [[], 200, false]);
});

test("HEY-588: a link of an archived ticket causes no read", async () => {
  const { call, state, tracker } = await heldBoard();
  tracker.link = async () => { throw Object.assign(new Error("A11-2 is archived"), { ticketArchived: true }); };
  const answer = await call("link");
  assert.match(answer.text, /^not linked/);
  assert.deepEqual(state.reads, []);
});

test("HEY-588: a key in lower case is read under the queued ticket's own key, and only the removed blocker is dropped, whatever its case", async () => {
  const { pool, state, entry } = await heldBoard();
  state.read = failing;
  await pool.rereadBlockers({ blocker: "a11-3", waiter: "a11-2", made: false });
  assert.deepEqual(keysOf(entry().blockers), ["A11-1"], "removing a relation of another blocker drops nothing");
  state.reads.length = 0;
  await pool.rereadBlockers({ blocker: "a11-1", waiter: "a11-2", made: false });
  assert.deepEqual([state.reads, entry().blockers], [[["A11-2"]], []]);
});

testEach("HEY-588: the read after a link write reads where the blockers' branches are when a start could wait on that, and not for a newly linked blocker", [
  { name: "a removal", made: false, blockers: [], head: "0123456789012345678901234567890123456789" },
  { name: "a run whose blockers were never read", made: true, blockers: undefined, head: "0123456789012345678901234567890123456789" },
  { name: "a new link on a run whose blockers were read", made: true, blockers: [], head: undefined },
] as const, async ({ made: isMade, blockers, head }) => {
  const branch = "admin/nbf-9";
  const blocker: Blocker = { key: "NBF-9", state: "started", status: "In Progress", pulls: {}, branch };
  const tracker = Object.assign(createFakeTracker(), { blockers: async () => new Map([["NBF-1", [blocker]]]), projectSummaries: undefined });
  const made = poolFixture({ keys: ["NBF-1"], max: 0, source: tracker, clones: { demo: temporaryDirectory("link-reread-clone-") } });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((each) => ({ ...each, blockers: blockers && [...blockers], ticket: { ...each.ticket, projectSummary: "https://github.com/o/demo" } })) });
  const git = async () => `0123456789012345678901234567890123456789\trefs/heads/${branch}\n`;
  await made.restart({ git }).rereadBlockers({ blocker: "NBF-8", waiter: "NBF-1", made: isMade });
  assert.equal(made.entry("NBF-1").blockers?.[0].head, head);
});

test("HEY-588: a read overtaken by a link write marks no ticket it was not asked about as out of date", async () => {
  const release = deferred();
  const reads: string[] = [];
  const blockers = async (keys: readonly string[]) => {
    reads.push(keys.join(","));
    if (reads.length === 1) await release.promise;
    return new Map<string, Blocker[]>();
  };
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], max: 0, source: Object.assign(createFakeTracker(), { blockers }) });
  const overtaken = made.pool.rereadBlockers({ blocker: "NBF-9", waiter: "NBF-1", made: true });
  await until(() => reads.length === 1);
  await made.pool.rereadBlockers({ blocker: "NBF-9", waiter: "NBF-1", made: true });
  await made.pool.rereadBlockers({ blocker: "NBF-9", waiter: "NBF-2", made: true });
  release.resolve();
  await overtaken;
  assert.deepEqual([reads, made.entry("NBF-2").blockersReadAt], [["NBF-1", "NBF-1", "NBF-2", "NBF-1"], 100]);
});

test("HEY-588: a link write is seen by every read that is out, not only the last one asked", () => {
  const startReads = { pending: new Set<Promise<void>>(), reading: new Set<string>() };
  const [endFirst, endSecond] = [watchLinkWrites(startReads), watchLinkWrites(startReads)];
  const write = { blocker: "A11-1", waiter: "A11-2", made: true };
  noteLinkWritten(startReads, write);
  assert.deepEqual([endFirst(), endSecond()], [[write], [write]]);
});

test("HEY-588: a link to a ticket whose run has started reads nothing", async () => {
  const { entry, call, pass, settled, state } = await linkBoard();
  await pass();
  assert.equal(entry().phase, "running", "POSITIVE CONTROL: the run is at work");
  state.reads.length = 0;
  await call("link");
  await settled();
  assert.deepEqual(state.reads, []);
});

test("HEY-588: a link the tracker already had keeps its blocker on the entry when the read fails", async () => {
  const { call, state, entry } = await heldBoard();
  state.read = failing;
  await call("link");
  assert.deepEqual(keysOf(entry().blockers), ["A11-1"]);
});

test("HEY-588: a run that left the queue while its blockers were read is answered as having nothing to say", async () => {
  const { pool, board, state } = await heldBoard();
  state.read = async () => {
    board.store.set({ ...board.store.get(), entries: [] });
    return failing();
  };
  assert.equal(await pool.rereadBlockers({ blocker: "A11-1", waiter: "A11-2", made: true }), null);
});

test("HEY-588: a removal marks only a queued run, and leaves blockers that were never read unread", () => {
  const queued = enqueue(emptyQueue(1), [fakeTicket("A11-2")], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  const removal = { blocker: "A11-1", waiter: "A11-2", made: false };
  const atWork: Queue = { ...queued, entries: queued.entries.map((each) => ({ ...each, phase: "running", blockersReadAt: 1 })) };
  assert.deepEqual(recordLinkWritten(atWork, removal), atWork);
  assert.equal(recordLinkWritten(queued, removal).entries[0].blockers, undefined);
});

test("HEY-588: a failed read the board could not record is answered all the same, with no time it asks again", async () => {
  const { pool, board, state } = await heldBoard();
  const set = board.store.set.bind(board.store);
  state.read = failing;
  Object.assign(board.store, { set: (next: Queue) => {
    if (next.entries.some((each) => each.blockersFailure !== undefined)) throw new Error("no space left");
    set(next);
  } });
  assert.deepEqual(await pool.rereadBlockers({ blocker: "A11-1", waiter: "A11-2", made: true }), { error: "the board's log says why", isHeld: true });
});

test("HEY-588: whatever fails as the board reads again is answered and not thrown", async () => {
  const made = poolFixture({ keys: ["NBF-1"], max: 0 });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((each) => ({ ...each, blockers: [], blockersReadAt: 1 })) });
  Object.assign(made.store, { set: () => { throw new Error("no space left\non device"); } });
  assert.deepEqual(await made.pool.rereadBlockers({ blocker: "NBF-9", waiter: "nbf-1", made: true }), { error: "no space left" });
});

testNoSaveIsLate("link-reread", async () => {
  const { board } = await linkBoard();
  return board;
});
