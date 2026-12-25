// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the queue and the connections are values; nothing is spawned and no network is reached
/**
 * HEY-138: each queued run held because its repository moved is one needs-you item, and no more.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync, utimesSync } from "node:fs";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { boardSignalsPath, loadSignals, setSignals } from "../board-signals/store.ts";
import { syncBoardSignals } from "../board-signals/sweep.ts";
import type { Connection } from "../remote-access/connections.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, Queue, RepoHold as RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import { syncStalls } from "../stalls/sweep.ts";
import { dropMoveRecord, saveMoveRecord } from "./move-record.ts";
import { movedSignals, syncRepoMoves as syncRepositoryMoves } from "./moved-signals.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 16, 8);
const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: NOW - 2 * DAY, configured: "a11ign/agent-org", movedTo: "hey-proxie/atomaut" };
const OWNER: Connection = { name: "atomaut", kind: "https", origin: "https://atomaut.example", keyFile: "/k", repos: ["hey-proxie/atomaut"] };
const REASON = "agent-org is held: its origin a11ign/agent-org now redirects to hey-proxie/atomaut; move its tickets to the board that owns hey-proxie/atomaut, or point the clone's origin at it";

const runOf = (key: string, over: Partial<Entry> = {}): Entry =>
  ({ ticket: { key, title: key }, phase: "queued", repos: ["agent-org"], blockers: [], paths: [], queuedAt: NOW - 3 * DAY, ...over }) as unknown as Entry;

/** A board over a queue of two held runs and a running one, whose holds a test changes. */
function boardOf() {
  const stateDirectory = tmpDir("repo-moves-");
  const queue: { repoHolds: Queue["repoHolds"]; entries: Entry[]; max: number; paused: boolean } = {
    entries: [runOf("X-1"), runOf("X-2"), runOf("X-3", { phase: "running", startedAt: NOW })], repoHolds: { "agent-org": TRANSFER }, max: 3, paused: false,
  };
  const context = { settings: { stateDir: stateDirectory, stallTimeoutHours: { run: 1, pull: 1 } }, store: { get: () => queue }, now: () => NOW } as unknown as PoolContext;
  const read = () => ({ connections: [OWNER], refusal: null, migrated: null });
  const later = () => ({ sync: () => syncRepositoryMoves({ ...context, now: () => NOW + DAY }, read) });
  return { queue, ctx: context, stateDir: stateDirectory, later, sync: () => syncRepositoryMoves(context, read), signals: () => loadSignals(stateDirectory) };
}

test("HEY-138: two held queued runs and a running one give one item for each queued run, naming the call that moves it", async () => {
  const board = boardOf();
  await board.sync();
  await board.sync();
  assert.deepEqual(board.signals(), ["X-1", "X-2"].map((key) => ({ kind: "needs-you", key, target: key, since: TRANSFER.since, reason: REASON,
    act: `move_ticket(key: "${key}", confirm: true) files it on atomaut, cancels it here and removes it from the queue` })));
  const items = attentionItems({ asks: [], queue: { entries: [] } as never, health: null, signals: board.signals() }, NOW);
  assert.deepEqual(items.map(({ kind, key }) => `${kind} ${key}`), ["needs-you X-1", "needs-you X-2"]);
});

test("HEY-138: a held run old enough to be stalled is still listed once, as the move and not as a stall", async () => {
  const board = boardOf();
  await board.sync();
  await syncStalls(board.ctx);
  assert.deepEqual(board.signals().filter(({ key }) => key === "X-1").map(({ kind }) => kind), ["needs-you"]);
});

test("HEY-273: a checked run's item, a needs-you of another source, causes no rewrite", async () => {
  const board = boardOf();
  await board.sync();
  setSignals(board.stateDir, "tracker-upkeep", [{ kind: "needs-you", key: "X-9", target: "checked-run:X-9", reason: "r", since: NOW, act: "a" }]);
  const path = boardSignalsPath(board.stateDir);
  utimesSync(path, 0, 0);
  await board.sync();
  assert.equal(statSync(path).mtimeMs, 0);
});

test("HEY-138: releasing the hold ends the items, and a run that leaves the queue ends its own", async () => {
  const board = boardOf();
  await board.sync();
  board.queue.entries = board.queue.entries.slice(1);
  await board.sync();
  assert.deepEqual(board.signals().map(({ key }) => key), ["X-2"]);
  board.queue.repoHolds = undefined;
  await board.sync();
  assert.deepEqual(board.signals(), []);
});

test("HEY-138: with no connection that owns the repository the item says what to add first, and a run already filed elsewhere says the move is to be finished", () => {
  const refiled = { key: "B-9", url: "u", board: "atomaut", repo: "agent-org", movedTo: "hey-proxie/atomaut" };
  const acts = movedSignals({ entries: [runOf("X-1"), runOf("X-2", { refiled })], repoHolds: { "agent-org": TRANSFER } }, () => undefined).map(({ act }) => act);
  assert.deepEqual(acts, [
    'add "hey-proxie/atomaut" to the repos of the connection of the board that owns it in connections.json, then move_ticket(key: "X-1", confirm: true); or file it there by hand, cancel it here and remove it',
    'move_ticket(key: "X-2", confirm: true) finishes the move: it is already filed as B-9 on atomaut, and is not filed again',
  ]);
});

test("HEY-138: a run the move would refuse is told to be moved by hand, and one filed elsewhere stays listed once its hold is gone", () => {
  const review = [{ repo: "a11ign/agent-org", url: "https://code.example.invalid/pull/7" }];
  const [act] = movedSignals({ entries: [runOf("X-1", { review })], repoHolds: { "agent-org": TRANSFER } }, () => "atomaut").map((signal) => signal.act);
  assert.equal(act, "move_ticket refuses this run, which has an open pull request (https://code.example.invalid/pull/7): finish or close that by hand, then file the ticket on the board that owns hey-proxie/atomaut, cancel it here and remove it");
  const refiled = { key: "B-9", url: "u", board: "atomaut", repo: "agent-org", movedTo: "hey-proxie/atomaut" };
  const [left] = movedSignals({ entries: [runOf("X-2", { refiled })], repoHolds: undefined }, () => undefined);
  assert.deepEqual([left.key, left.reason, left.act], ["X-2", "X-2 is filed as B-9 on atomaut and is still queued here",
    'move_ticket(key: "X-2", confirm: true) finishes the move: it is already filed as B-9 on atomaut, and is not filed again']);
});

test("HEY-138: the board's signals sweep asks the repo-moves source", async () => {
  const board = boardOf();
  await syncBoardSignals(board.ctx);
  assert.deepEqual(board.signals().filter(({ kind }) => kind === "needs-you").map(({ key }) => key), ["X-1", "X-2"]);
});

test("HEY-318: a move left unfinished with no queued run is listed until its record is dropped, and keeps the time it was first listed", async () => {
  const board = boardOf();
  board.queue.entries = [];
  saveMoveRecord(board.stateDir, "X-7", { key: "B-9", url: "https://tracker.example.invalid/B-9", board: "atomaut", repo: "hey-proxie/atomaut", movedTo: "hey-proxie/atomaut" });
  await board.sync();
  await board.later().sync();
  assert.deepEqual(board.signals(), [{ kind: "needs-you", key: "X-7", target: "X-7", since: NOW, reason: "X-7 is filed as B-9 on atomaut and is not closed here",
    act: 'move_ticket(key: "X-7", confirm: true) finishes the move: it is already filed as B-9 on atomaut, and is not filed again' }]);
  dropMoveRecord(board.stateDir, "X-7");
  await board.sync();
  assert.deepEqual(board.signals(), []);
});

test("HEY-318: a queued run held with an unfinished record is listed once", async () => {
  const board = boardOf();
  board.queue.entries = [runOf("X-1")];
  saveMoveRecord(board.stateDir, "X-1", { key: "B-9", url: "https://tracker.example.invalid/B-9", board: "atomaut", repo: "agent-org", movedTo: "hey-proxie/atomaut" });
  await board.sync();
  assert.deepEqual(board.signals().map(({ key }) => key), ["X-1"]);
});
