// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host, the tracker and the owning board are fakes in memory; no clone exists on disk, so no git is asked
/**
 * HEY-392: a queued ticket whose repository the board cannot push to is moved to the board that owns it, or is told why it stays.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { NamingPull } from "../../plugins/contracts/code-host.types.ts";
import { loadSignals } from "../board-signals/store.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolDeps } from "../pool/pool-seams.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import { syncAwayMoves } from "./away-moves.ts";
import { moveRecordOf, saveMoveRecord } from "./move-record.ts";
import { syncRepoMoves } from "./moved-signals.ts";
import type { OwningBoardDeps } from "./owning-board.ts";
import { checkTransfers } from "./transfer-check.ts";
import { unconfirmedMoves } from "./unconfirmed-moves.ts";
import type { Connection } from "../remote-access/connections.types.ts";

const CLONE = "agent-org";
const NAME = "hey-proxie/atomaut";
const OWNER: Connection = { name: "atomaut", kind: "https", origin: "https://atomaut.example", keyFile: "/k", repos: [NAME] };
const FILED = { status: 200, body: JSON.stringify({ key: "B-9", url: "https://tracker.example.invalid/B-9" }) };
const DESCRIPTION = "## Problem\n\nIt is red.\n\n## Decisions (the chairman, 2026-12-15)\n\n* **Decision:** keep it small\n";
const PULL = { url: "https://code.example.invalid/pull/7", repo: NAME, state: "open", body: "Refs X-1" } as NamingPull;

type Options = Readonly<{ entry?: Partial<Entry>; connections?: readonly Connection[]; pulls?: readonly NamingPull[] | null; unanswered?: boolean; status?: number; checked?: boolean }>;

/**
 * A board holding one queued run of a repository it cannot push to.
 *
 * @param options what the test changes
 */
async function boardOf(options: Options = {}) {
  await loadReviewerGate();
  const tracker = createFakeTracker([fakeTicket("X-1", { team: "X", title: "Fix the red test", description: DESCRIPTION, priority: 2 })]);
  const host = createFakeCodeHost();
  host.seedRepositoryName("a11ign/agent-org", NAME);
  host.seedPushAccess(NAME, false);
  const pulls = options.pulls === undefined ? [] : options.pulls;
  Object.assign(host, { pullsNaming: async () => pulls });
  const made = poolFixture({ keys: ["X-1"], clones: { [CLONE]: `/nowhere/${CLONE}` } });
  const [queued] = made.store.get().entries;
  made.store.set({ ...made.store.get(), entries: [{ ...queued, plannedRepo: CLONE, ...options.entry }] });
  const ctx: PoolContext = newPoolContext(made.store, { settings: made.settings, source: tracker, hook: { node: "/node", bin: "/bin.ts" }, herdr: () => "", codeHost: host } as unknown as PoolDeps);
  if (options.checked !== false) await checkTransfers(ctx, () => "https://github.com/a11ign/agent-org.git");
  const sent: string[] = [];
  const read = () => ({ connections: options.connections ?? [OWNER], refusal: null, migrated: null });
  const owning: OwningBoardDeps = {
    read,
    connect: () => ({ reach: async () => ({ key: "k", host: "h", address: { origin: "https://atomaut.example" }, terminal: (template) => template }), close: () => {} }),
    forward: async (_target, request) => {
      sent.push(request.body ?? "");
      if (options.unanswered === true) throw new Error("socket hang up");
      return options.status === undefined ? FILED : { status: options.status, body: JSON.stringify({ error: "the tracker did not file the ticket: socket hang up" }) };
    },
  };
  const sweep = async () => {
    await syncAwayMoves(ctx, owning);
    await syncRepoMoves(ctx, read);
  };
  const items = () => loadSignals(made.settings.stateDir).filter(({ key }) => key === "X-1");
  const entries = () => made.store.get().entries;
  return { ctx, tracker, sent, sweep, items, entries, stateDir: made.settings.stateDir };
}

test("HEY-392: with an owning board, the ticket is filed there with its text and Decisions, commented, Canceled and off the queue", async () => {
  const board = await boardOf();
  await board.sweep();
  assert.equal(board.sent.length, 1);
  const { title, description, who } = JSON.parse(board.sent[0]) as Record<string, string>;
  assert.equal(title, "Fix the red test");
  assert.ok(description.endsWith(DESCRIPTION), description);
  assert.equal(who, "the board");
  assert.deepEqual(board.tracker.comments, [{ key: "X-1", text: "Moved to B-9 on atomaut: https://tracker.example.invalid/B-9" }]);
  assert.equal(board.tracker.ticketOf("X-1")?.status, "Canceled");
  assert.match(board.tracker.ticketOf("X-1")?.description ?? "", /\* \*\*Decision:\*\* Moved to B-9 on atomaut/);
  assert.deepEqual(board.entries(), []);
  assert.deepEqual(board.items(), []);
  assert.equal(unconfirmedMoves(board.stateDir).size, 0);
});

test("HEY-392: with no board that owns the repository, the run stays queued and its item names the repository and the missing access", async () => {
  const board = await boardOf({ connections: [] });
  await board.sweep();
  assert.deepEqual(board.sent, []);
  assert.equal(board.entries().length, 1);
  assert.equal(board.items()[0].reason, `${CLONE} is held: this board has no push access to ${NAME} (its origin a11ign/agent-org now redirects there)`);
  assert.match(board.items()[0].act, /^this board has no push access to hey-proxie\/atomaut and knows no board that owns it: add it to the repos/);
});

testEach("a run with something to lose, or not wholly elsewhere, is told and not moved", [
  { name: "a pull request on the run", options: { entry: { review: [{ repo: NAME, url: PULL.url }] } }, said: /^not moved: it has an open pull request \(https:\/\/code\.example\.invalid\/pull\/7\)/ },
  { name: "a pull request only the host knows", options: { pulls: [PULL] }, said: /^not moved: it has an open pull request \(https:\/\/code\.example\.invalid\/pull\/7\)/ },
  { name: "merged plan steps", options: { entry: { steps: [{ prs: [] }] } }, said: /^not moved: it has plan steps already merged/ },
  { name: "a worktree of an earlier run", options: { entry: { repos: [CLONE] } }, said: /^not moved: an earlier run made a worktree of agent-org; check it for commits, then move_ticket\(key: "X-1", repo: "hey-proxie\/atomaut", confirm: true\)$/ },
  { name: "a repository it can push to as well", options: { entry: { paths: ["plugin:a.ts"] } }, said: /^not moved: it also works where this board can push/ },
], async ({ options, said }) => {
  const board = await boardOf(options as Options);
  await board.sweep();
  assert.deepEqual(board.sent, []);
  assert.equal(board.tracker.ticketOf("X-1")?.status, "Todo");
  assert.match(board.items()[0].act, said as RegExp);
});

test("HEY-392: a host that cannot list the pull requests moves nothing", async () => {
  const board = await boardOf({ pulls: null });
  await board.sweep();
  assert.deepEqual(board.sent, []);
  assert.equal(board.entries().length, 1);
});

test("HEY-392: a hold kept from before a restart moves nothing until this process has read the refusal", async () => {
  const board = await boardOf({ checked: false });
  const queue = board.ctx.store.get();
  board.ctx.store.set({ ...queue, repoHolds: { [CLONE]: { kind: "access", reason: "r", since: 1, configured: NAME } } });
  await board.sweep();
  assert.deepEqual(board.sent, []);
});

test("HEY-392: a send that got no answer is never repeated, and the item says to look on the other board first", async () => {
  const board = await boardOf({ unanswered: true });
  await board.sweep();
  await board.sweep();
  assert.equal(board.sent.length, 1);
  assert.deepEqual([...unconfirmedMoves(board.stateDir)], ["X-1"]);
  assert.equal(moveRecordOf(board.stateDir, "X-1"), undefined);
  assert.match(board.items()[0].act, /^look on the board that owns hey-proxie\/atomaut .* a send got no answer, or a server error$/);
});

testEach("a run that changes while the host is asked for its pull requests is judged again, and not moved", [
  { name: "taken off the queue", change: () => [] },
  { name: "given a worktree", change: (entries: readonly Entry[]) => entries.map((entry) => ({ ...entry, repos: [CLONE] })) },
], async ({ change }) => {
  const board = await boardOf();
  Object.assign(board.ctx.codeHost, { pullsNaming: async () => {
    const queue = board.ctx.store.get();
    board.ctx.store.set({ ...queue, entries: (change as (entries: readonly Entry[]) => Entry[])(queue.entries) });
    return [];
  } });
  await board.sweep();
  assert.deepEqual(board.sent, []);
  assert.equal(board.tracker.ticketOf("X-1")?.status, "Todo");
});

test("HEY-392: a person's move that stopped half way is left for them, with the state they asked for", async () => {
  const board = await boardOf();
  saveMoveRecord(board.stateDir, "X-1", { key: "B-9", url: "u", board: "atomaut", repo: CLONE, movedTo: NAME });
  await board.sweep();
  assert.equal(board.tracker.ticketOf("X-1")?.status, "Todo");
  assert.equal(board.entries().length, 1);
});

testEach("HEY-392: an owning board's error answer is sent again only when it says nothing was filed", [
  { name: "a 502, which its tracker's lost response also gives", status: 502, sends: 1, noted: ["X-1"] },
  { name: "a 400, which is a refusal", status: 400, sends: 2, noted: [] },
], async ({ status, sends, noted }) => {
  const board = await boardOf({ status: status as number });
  await board.sweep();
  await board.sweep();
  assert.equal(board.sent.length, sends);
  assert.deepEqual([...unconfirmedMoves(board.stateDir)], noted);
});
