import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { syncBoardSignals } from "../board-signals/sweep.ts";
import { FROZEN_FILE } from "../host-pressure/relief.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { syncTicketlessPulls } from "../ticketless-pulls/sweep.ts";
import { HOUR, MINUTE, NOW, pullState, queuedEvent, queueOf, run } from "./stall-cases.test.support.ts";
import { syncStalls } from "./sweep.ts";
import type { BoardSetup, World } from "./sweep.types.ts";

const REPOSITORY = "a11ign/a11ign";
const FREE = "https://github.com/a11ign/a11ign/pull/5755";
const HELD = "https://github.com/a11ign/a11ign/pull/5760";
const OTHER = "https://github.com/a11ign/a11ign/pull/5761";
const ELSEWHERE = "https://github.com/a11ign/control/pull/9";

/** A board over `world`, with a state directory of its own: the queue is `world.entries`, each with its `queued` event in the log. */
function boardOf(world: World): BoardSetup {
  const stateDirectory = temporaryDirectory("stalls-");
  const codeHost = {
    readOwnLogin: async () => "a11ign-worker[bot]",
    openPullUrlsOf: async (repository: string) => {
      if (repository === world.rejects) throw new Error("HTTP 502");
      return repository === REPOSITORY ? world.urls : (world.control ?? []);
    },
    readReviewState: async (url: string) => world.states[url] ?? null,
    readPullFeedback: async (url: string) => world.feedback?.[url] ?? null,
  };
  const queue = { ...queueOf(world.entries), ...(world.moves !== undefined && { repoMoves: world.moves }) };
  const context = { settings: { stateDir: stateDirectory, filing: { dailyCap: 10 }, stallTimeoutHours: world.timeouts ?? { run: 3, pull: 3 } }, source: {}, deps: {}, get reviewer() { return world.reviewerOn ? {} : undefined; }, codeHost, store: { get: () => queue }, now: () => NOW } as unknown as PoolContext;
  return { ctx: context, stateDir: stateDirectory };
}

const world = (over: Partial<World> = {}): World => ({ urls: [FREE], states: { [FREE]: pullState(5 * HOUR) }, entries: [], reviewerOn: true, ...over });
const sync = (context: PoolContext): Promise<void> => syncStalls(context, async () => [REPOSITORY]);
const stalled = (stateDirectory: string): BoardSignal[] => loadSignals(stateDirectory).filter(({ kind }) => kind === "stalled");
/** `entry`, holding the pull request at `url`: its outcome names it, unless `entry` already has one. */
const holding = (entry: Entry, url: string): Entry => ({ outcome: { kind: "ready-pr", prs: [{ repo: REPOSITORY, url }] }, ...entry }) as unknown as Entry;

test("A11-552: an open pull request no ticket holds, 5 h without an event, is one stalled signal, and needs_attention lists it after the specific detectors", async () => {
  const { ctx, stateDir: stateDirectory } = boardOf(world());
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory), [{ kind: "stalled", key: null, target: FREE, since: NOW - 5 * HOUR,
    reason: "a11ign/a11ign #5755 has had no new event for 5 h 0 min (stall timeout 3 h): last pull request updated at 07:00Z",
    act: `no board action: comment on it, close it with close_pr(pull: "${FREE}"), or file a ticket for it with file_ticket` }]);
  const items = attentionItems({ asks: [], queue: { entries: [], paused: false, max: 3 }, health: null, signals: loadSignals(stateDirectory) }, NOW);
  assert.deepEqual(items.map(({ kind, target }) => [kind, target]), [["stalled", FREE]]);
});

test("A11-552: a pull request 2 h without an event is not listed, and a check that completed 1 h ago is an event", async () => {
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [FREE, OTHER], states: { [FREE]: pullState(2 * HOUR), [OTHER]: pullState(5 * HOUR, { checkEvents: [{ name: "gate", event: "completed", at: NOW - HOUR }] }) } }));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory), []);
});

test("A11-552: a pull request already listed as ticketless-pull is not listed again, though it is 5 h old; the same pull request, once unblocked, is", async () => {
  const head = "abcdef1234567890";
  const blocked = pullState(5 * HOUR, { head, reviews: [{ author: "a11ign-reviewer[bot]", state: "CHANGES_REQUESTED", commit: head, at: NOW - 21 * MINUTE }] });
  const green = { head, failing: [], failedAt: null } as unknown as PullFeedback;
  const { ctx, stateDir: stateDirectory } = boardOf(world({ states: { [FREE]: blocked }, feedback: { [FREE]: green } }));
  await syncBoardSignals(ctx, [{ name: "ticketless pulls", sync: (board) => syncTicketlessPulls(board, async () => [REPOSITORY]) }, { name: "stalls", sync: sync }]);
  assert.deepEqual(loadSignals(stateDirectory).map(({ kind, target }) => [kind, target]), [["ticketless-pull", FREE]], "listed once, as the specific signal");
  const { ctx: unblocked, stateDir: other } = boardOf(world({ states: { [FREE]: pullState(5 * HOUR, { head }) }, feedback: { [FREE]: green } }));
  await syncBoardSignals(unblocked, [{ name: "ticketless pulls", sync: (board) => syncTicketlessPulls(board, async () => [REPOSITORY]) }, { name: "stalls", sync: sync }]);
  assert.deepEqual(loadSignals(other).map(({ kind }) => kind), ["stalled"]);
});

test("A11-552: a pull request a finished run holds is listed under that ticket, with respond; one held by a run still working is that run's, and one its run's card already explains is not listed", async () => {
  const entries = [holding(run("A11-9", "finished"), FREE), holding(run("A11-10", "running", { idleSince: NOW - HOUR }), HELD),
    run("A11-11", "finished", { outcome: { kind: "needs-human", reason: "q" }, opened: [{ repo: REPOSITORY, url: OTHER }] })];
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [FREE, HELD, OTHER], states: { [FREE]: pullState(5 * HOUR), [HELD]: pullState(5 * HOUR), [OTHER]: pullState(5 * HOUR) }, entries }));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory).map(({ key, target, act }) => [key, target, act]), [["A11-9", FREE, "respond(key: \"A11-9\") to start a round on it"]]);
});

test("A11-552: a draft pull request and an outside author's are not listed: each waits on its own author", async () => {
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [FREE, OTHER], states: { [FREE]: pullState(5 * HOUR, { isDraft: true }), [OTHER]: pullState(5 * HOUR, { trust: "outside" as ReviewState["trust"] }) } }));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory), []);
});

test("A11-552: a repository whose open-pull list cannot be read keeps the last sweep's stalled signals for its pull requests, and leaves the others alone", async () => {
  const kept: BoardSignal = { kind: "stalled", key: null, target: FREE, since: NOW - 6 * HOUR, reason: "a11ign/a11ign #5755 has had no new event for 6 h 0 min", act: "x" };
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: null }));
  setSignals(stateDirectory, "stalls", [kept]);
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory), [kept], "an unread list is not a clear");
  const { ctx: read, stateDir: readDirectory } = boardOf(world({ urls: [] }));
  setSignals(readDirectory, "stalls", [kept]);
  await sync(read);
  assert.deepEqual(stalled(readDirectory), [], "a list that reads empty clears it");
});

test("A11-552: of two watched repositories, the one whose list rejects keeps its last signals and the one that reads is judged anew: its old signal for a pull request no longer open is cleared", async () => {
  const keptOf = (target: string): BoardSignal => ({ kind: "stalled", key: null, target, since: NOW - 6 * HOUR, reason: "x", act: "x" });
  const twoRepositories = async (): Promise<readonly string[]> => [REPOSITORY, "a11ign/control"];
  const { ctx, stateDir: stateDirectory } = boardOf(world({ rejects: REPOSITORY, control: [] }));
  setSignals(stateDirectory, "stalls", [keptOf(FREE), keptOf(ELSEWHERE)]);
  await syncStalls(ctx, twoRepositories);
  assert.deepEqual(stalled(stateDirectory).map(({ target }) => target), [FREE], "the unread repository's signal stands; the read one's, no longer open, is gone");
  const { ctx: both, stateDir: bothDirectory } = boardOf(world({ urls: [], control: [ELSEWHERE], states: { [ELSEWHERE]: pullState(5 * HOUR) } }));
  setSignals(bothDirectory, "stalls", [keptOf(FREE)]);
  await syncStalls(both, twoRepositories);
  assert.deepEqual(stalled(bothDirectory).map(({ target }) => target), [ELSEWHERE], "with both read, the first's old signal is cleared and the second's pull request is listed");
});

test("A11-552: a pull request whose state cannot be read keeps its last signal, and writes none it had not", async () => {
  const kept: BoardSignal = { kind: "stalled", key: null, target: FREE, since: NOW - 6 * HOUR, reason: "a11ign/a11ign #5755 has had no new event for 6 h 0 min", act: "x" };
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [FREE, OTHER], states: { [FREE]: null, [OTHER]: null } }));
  setSignals(stateDirectory, "stalls", [kept]);
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory), [kept]);
});

test("A11-552: where the watched repositories cannot be read, every last pull request signal stands and the runs are still read", async () => {
  const kept: BoardSignal = { kind: "stalled", key: null, target: FREE, since: NOW - 6 * HOUR, reason: "a11ign/a11ign #5755 has had no new event for 6 h 0 min", act: "x" };
  const { ctx, stateDir: stateDirectory } = boardOf(world({ entries: [run("A11-1", "queued", { queuedAt: NOW - 4 * HOUR })] }));
  setSignals(stateDirectory, "stalls", [kept]);
  await syncStalls(ctx, async () => { throw new Error("the reviewer's gate does not load"); });
  assert.deepEqual(stalled(stateDirectory).map(({ key, target }) => [key, target]), [["A11-1", "A11-1"], [null, FREE]]);
});

test("A11-552: a board with no reviewer lists its runs and drops the pull request signals it kept from when it had one", async () => {
  const kept: BoardSignal = { kind: "stalled", key: null, target: FREE, since: NOW - 6 * HOUR, reason: "x", act: "x" };
  const { ctx, stateDir: stateDirectory } = boardOf(world({ reviewerOn: false, entries: [run("A11-1", "queued", { queuedAt: NOW - 4 * HOUR })] }));
  setSignals(stateDirectory, "stalls", [kept]);
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory).map(({ target }) => target), ["A11-1"]);
});

test("A11-552: a run whose last event is 4 h old is listed, one 2 h old is not, and a queued run behind a blocker that moved 10 min ago is not", async () => {
  const entries = [run("A11-1", "queued", { queuedAt: NOW - 4 * HOUR }), run("A11-2", "queued", { queuedAt: NOW - 2 * HOUR }), run("A11-W", "queued", { queuedAt: NOW - 5 * HOUR, blockers: [{ key: "A11-B", state: "In Progress", status: "running" }] }),
    run("A11-B", "running", { startedAt: NOW - 6 * HOUR, working: { reason: "x", at: NOW - 10 * MINUTE } })];
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [], entries }));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory).map(({ key, since }) => [key, since]), [["A11-1", NOW - 4 * HOUR]]);
  void queuedEvent;
});

test("HEY-113: a queued run blocked by open tickets that are not on the board, idle 10 h, writes no stalled signal; an unblocked one idle as long still does", async () => {
  const blockers = [{ key: "A11-613", state: "Todo", status: "queued" }, { key: "A11-614", state: "Todo", status: "queued" }];
  const entries = [run("A11-612", "queued", { queuedAt: NOW - 10 * HOUR - 29 * MINUTE, blockers }), run("A11-1", "queued", { queuedAt: NOW - 10 * HOUR })];
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [], entries }));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory).map(({ key }) => key), ["A11-1"]);
});

test("A11-552: a run that waits on the person's session is listed by its session ask and not as a stall, whatever its age", async () => {
  const asking = run("A11-8", "running", { idleSince: NOW - 9 * HOUR, working: { reason: "ask", at: NOW - 9 * HOUR, waits: [{ kind: "session", ask: "run it", escalation: "access" }] } });
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [], entries: [asking, run("A11-1", "queued", { queuedAt: NOW - 4 * HOUR })] }));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory).map(({ key }) => key), ["A11-1"]);
});

test("A11-552: a run whose pull request cannot be read keeps its last signal, and is not newly listed", async () => {
  const holding = run("A11-3", "queued", { queuedAt: NOW - 6 * HOUR, outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/control", url: ELSEWHERE }] } });
  const kept: BoardSignal = { kind: "stalled", key: "A11-3", target: "A11-3", since: NOW - 7 * HOUR, reason: "A11-3 has had no new event", act: "x" };
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [], entries: [holding] }));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory), [], "unread, and none was written before");
  setSignals(stateDirectory, "stalls", [kept]);
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory), [kept]);
  const { ctx: read, stateDir: readDirectory } = boardOf(world({ urls: [], entries: [holding], states: { [ELSEWHERE]: pullState(HOUR) } }));
  setSignals(readDirectory, "stalls", [kept]);
  await sync(read);
  assert.deepEqual(stalled(readDirectory), [], "read, its pull request moved 1 h ago, so the run is not stalled");
});

test("A11-552: each kind's timeout is its own: a run at 1.5 h and a pull request at 12 h", async () => {
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [FREE], states: { [FREE]: pullState(5 * HOUR) }, entries: [run("A11-1", "queued", { queuedAt: NOW - 2 * HOUR })], timeouts: { run: 1.5, pull: 12 } }));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory).map(({ target }) => target), ["A11-1"]);
});

test("A11-552: nothing to write, and nothing written before, writes no file", async () => {
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [], states: {} }));
  await sync(ctx);
  assert.deepEqual(loadSignals(stateDirectory), []);
});

test("HEY-140: the sweep lists a run that went quiet between passes of a repeating step, though it is finished", async () => {
  const entry = holding(run("A11-9", "finished", { partial: "pass 2 of step 3 (repeats)", pullStates: { [HELD]: "merged" }, queuedAt: NOW - 5 * HOUR }), HELD);
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [], states: {}, entries: [entry] }));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory).map(({ key, target }) => [key, target]), [["A11-9", "A11-9"]]);
});

test("HEY-143: a frozen run is quiet because it is frozen, so it is not listed as stalled", async () => {
  const entries = [run("A11-1", "queued", { queuedAt: NOW - 4 * HOUR }), run("A11-2", "queued", { queuedAt: NOW - 4 * HOUR })];
  const { ctx, stateDir: stateDirectory } = boardOf(world({ urls: [], entries }));
  writeFileSync(join(stateDirectory, FROZEN_FILE), JSON.stringify([{ unit: "agent-org-run-A11_1", since: NOW, bytes: 1, scopes: [], phase: "queued" }]));
  await sync(ctx);
  assert.deepEqual(stalled(stateDirectory).map(({ key }) => key), ["A11-2"]);
});

/** A repository that moved: a finished run recorded its pull request under the old name, and the code host lists it under the new one. */
const OLD_NAME = "https://github.com/a11ign/agent-org/pull/7";
const NEW_NAME = "https://github.com/hey-proxie/atomaut/pull/7";
const MOVED = { "a11ign/agent-org": "hey-proxie/atomaut" };
/** A finished run whose card already explains it (it ended `needs-human`), with its pull request recorded as opened under the old name. */
const explainedUnderOldName = (): Entry => run("HEY-152", "finished", { outcome: { kind: "needs-human", reason: "q" }, opened: [{ repo: "a11ign/agent-org", url: OLD_NAME }] });

test("HEY-152: a finished run's pull request recorded under the repository's old name is that run's, so the code host's new address raises no stall; without the move it raises one with no ticket", async () => {
  const states = { [NEW_NAME]: pullState(5 * HOUR) };
  const moved = boardOf(world({ urls: [NEW_NAME], states, entries: [explainedUnderOldName()], moves: MOVED }));
  await sync(moved.ctx);
  assert.deepEqual(stalled(moved.stateDir), [], "the run's card explains it, and the move says the run holds this pull request");
  const unmoved = boardOf(world({ urls: [NEW_NAME], states, entries: [explainedUnderOldName()] }));
  await sync(unmoved.ctx);
  assert.deepEqual(stalled(unmoved.stateDir).map(({ key, target }) => [key, target]), [[null, NEW_NAME]], "the cause: with no move the same pull request reads as no run's");
});
