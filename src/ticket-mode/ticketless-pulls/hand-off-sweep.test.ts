// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every code host here is a fake injected through the pool context; no case asks which GitHub account the host declares
import { test } from "node:test";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host.types.ts";
import { loadSignals } from "../board-signals/store.ts";
import { saveUpkeep } from "../tracker-upkeep/state.ts";
import { EMPTY_LEDGER, saveLedger, withFiled } from "../board-filing/ledger.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { handOffLine } from "./hand-off.ts";
import { HAND_OFF_FILE, loadHandOffs } from "./hand-off-ledger.ts";
import { syncTicketlessPulls } from "./sweep.ts";
import type { World, TestBoard, TrackerSearchHit, SignalCard, OwnLoginHost } from "./hand-off-sweep.types.ts";
import assert from "node:assert/strict";

const MIN = 60_000;
const NOW = 1_764_950_000_000;
const REPOSITORY = "a11ign/a11ign";
const PULL = "https://github.com/a11ign/a11ign/pull/5782";
const HEAD = "abcdef1234567890";
const NEXT_HEAD = "fedcba0987654321";
const REVIEWER = "a11ign-reviewer[bot]";

/**
 * The pull request at `head`, with `over` for what differs (by default changes requested 21 minutes ago) and `view` for what GitHub says of it besides.
 * @param over what differs from the default state
 * @param over.view what GitHub says of the pull request besides, merged into the view
 */
const stateOf = ({ view = {}, ...over }: Partial<ReviewState> = {}): ReviewState => ({
  head: HEAD, trust: "inside", settled: true,
  reviews: [{ author: REVIEWER, state: "CHANGES_REQUESTED", commit: HEAD, at: NOW - 21 * MIN }],
  view: { title: "feat: sweep", headRefName: "feat/sweep", baseRefName: "main", reviews: [{ body: "Missing tests.", commit: { oid: HEAD }, submittedAt: new Date(NOW - 21 * MIN).toISOString() }], ...view },
  ...over,
});

const approved = (ago: number): ReviewState => stateOf({ head: HEAD, reviews: [{ author: "dana", state: "APPROVED", commit: HEAD, at: NOW - ago }] });
const feedbackOf = (over: Partial<Record<string, unknown>> = {}): PullFeedback => ({ head: HEAD, failing: [], failedAt: null, conflicting: false, approvedAtHead: false, base: "main", ...over }) as unknown as PullFeedback;
const CONFLICT = feedbackOf({ conflicting: true, approvedAtHead: true });const world = (over: Partial<World> = {}): World => ({
  states: { [PULL]: stateOf() }, feedback: { [PULL]: feedbackOf() }, entries: [], now: NOW, hasCreate: true, hasQueue: true, dailyCap: 10, holds: undefined,
  create: null, queue: null, queueThrows: false, search: "none", found: null, filed: [], queued: [], searched: [], ...over,
});

/** Two sweeps of the world `over` file and queue nothing; `name` says which case it is. */
async function assertNothingFiled(name: string, over: Partial<World>): Promise<void> {
  const scene = world(over);
  const { ctx } = boardOf(scene);
  await sync(ctx);
  await sync(ctx);
  assert.deepEqual([name, scene.filed.length, scene.queued.length], [name, 0, 0]);
}

/** A sweep of the world `over` raises the card, whose act matches `act`; `name` says which case it is. */
async function assertCard(name: string, over: Partial<World>, act: RegExp): Promise<void> {
  const { ctx, stateDir: stateDirectory } = boardOf(world(over));
  await sync(ctx);
  assert.match(cardOf(stateDirectory).act, act, name);
  assert.match(cardOf(stateDirectory).reason, /^a11ign\/a11ign #5782 \(no ticket holds it\): changes requested by /, name);
}

/** Four sweeps of the world `over`, the last three after the case is due, file and queue exactly one ticket. */
async function assertOneTicket(over: Partial<World>): Promise<void> {
  const scene = world(over);
  const { ctx } = boardOf(scene);
  await sync(ctx);
  scene.now += 21 * MIN;
  for (let sweep = 0; sweep < 3; sweep += 1) await sync(ctx);
  assert.deepEqual([scene.filed.length, scene.queued.length], [1, 1]);
}

/** A board over `scene`; `stateDirectory` is its own. A second board over the same `stateDirectory` is a restart. */
function boardOf(scene: World, stateDirectory = temporaryDirectory("hand-off-sweep-")): TestBoard {
  const source = {
    ...(scene.hasCreate ? {
      createTicket: async (ticket: TrackerSearchHit) => {
        if (scene.create !== null) throw new Error(scene.create);
        scene.filed.push(ticket);
        const key = `HEY-${900 + scene.filed.length}`;
        return { key, url: `https://tracker/${key}`, team: "HEY", label: "agent" };
      },
    } : {}),
    ...(scene.search === "none" ? {} : {
      search: async (text: string) => {
        scene.searched.push(text);
        if (scene.search === "fails") throw new Error("HTTP 502");
        return scene.found === null ? [] : [{ key: scene.found, title: "fix: x", description: `...\n\n${text}\n` }];
      },
    }),
  };
  const dependencies = {
    runChoice: () => ({ model: "sonnet", effort: "high" }),
    queueWritten: async (keys: readonly string[], after: unknown) => {
      scene.queued.push({ keys, after });
      if (scene.queueThrows) throw new Error("the queue file is locked\nsecond line");
      if (scene.queue !== null) return { refused: scene.queue };
      scene.entries.push({ ticket: { key: keys[0] }, phase: "queued" } as unknown as Entry);
      return { queued: keys.length };
    },
  };
  const codeHost = {
    readOwnLogin: async () => "a11ign-worker[bot]",
    openPullUrlsOf: async (repository: string) => (repository === REPOSITORY ? Object.keys(scene.states) : []),
    readReviewState: async (url: string) => scene.states[url] ?? null,
    readPullFeedback: async (url: string) => scene.feedback[url] ?? null,
  };
  const context = {
    settings: { stateDir: stateDirectory, filing: { dailyCap: scene.dailyCap } }, source, deps: { ...dependencies, ...(scene.hasQueue ? {} : { queueWritten: undefined }) }, codeHost,
    get reviewer() { return {}; }, store: { get: () => ({ entries: scene.entries, repoHolds: scene.holds }) }, now: () => scene.now,
  } as unknown as PoolContext;
  return { ctx: context, stateDir: stateDirectory };
}

const sync = (context: PoolContext): Promise<void> => syncTicketlessPulls(context, async () => [REPOSITORY]);
const kinds = (stateDirectory: string): string[] => loadSignals(stateDirectory).map(({ kind }) => kind);
const cardOf = (stateDirectory: string): SignalCard => loadSignals(stateDirectory).find(({ kind }) => kind === "ticketless-pull")!;

test("HEY-157: a ticketless pull request with changes requested for 21 minutes gets one ticket that names it, quotes the review and gives 45 minutes, queued unplanned on the saved choice, and no card", async () => {
  const scene = world();
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  assert.equal(scene.filed.length, 1);
  assert.equal(scene.filed[0]!.title, "fix(a11ign): answer the changes requested on a11ign/a11ign #5782");
  assert.match(scene.filed[0]!.description, /> Changes requested by a11ign-reviewer\[bot\] at abcdef1:\n>\n> Missing tests\./);
  assert.match(scene.filed[0]!.description, /## Time budget\n\n45 minutes\./);
  assert.match(scene.filed[0]!.description, /Ticketless hand-off: https:\/\/github\.com\/a11ign\/a11ign\/pull\/5782@abcdef1234567890/);
  assert.deepEqual(scene.queued, [{ keys: ["HEY-901"], after: { model: "sonnet", effort: "high", plan: false } }]);
  assert.deepEqual(kinds(stateDirectory), [], "no card while the hand-off stands");
  assert.equal(loadHandOffs(stateDirectory)[`${PULL}@${HEAD}`]?.queued, true);
});

test("HEY-157: an approved pull request that conflicts at its head gets one ticket that names the base and the approver, and neither a ticketless-pull nor a stalled card", async () => {
  const scene = world({ states: { [PULL]: approved(60 * MIN) }, feedback: { [PULL]: CONFLICT } });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  assert.equal(scene.filed.length, 0, "a conflict is due 20 minutes after the board first saw it");
  scene.now += 21 * MIN;
  await sync(ctx);
  assert.equal(scene.filed.length, 1);
  assert.equal(scene.filed[0]!.title, "fix(a11ign): resolve the merge conflict on a11ign/a11ign #5782");
  assert.match(scene.filed[0]!.description, /Approved by dana at abcdef1, and it conflicts with `main`/);
  assert.equal(scene.queued.length, 1);
  assert.deepEqual(kinds(stateDirectory), []);
});

test("HEY-157: nothing is filed at 19 minutes, for an outside author, a draft, a pull request a run holds, a red-only one, or an approved one with no conflict", async () => {
  const held = "https://github.com/a11ign/a11ign/pull/5760";
  const cases: [string, Partial<World>][] = [
    ["19 minutes", { states: { [PULL]: stateOf({ reviews: [{ author: REVIEWER, state: "CHANGES_REQUESTED", commit: HEAD, at: NOW - 19 * MIN }] }) } }],
    ["an outside author", { states: { [PULL]: stateOf({ trust: "outside" }) } }],
    ["a draft", { states: { [PULL]: stateOf({ view: { isDraft: true } }) } }],
    ["a pull request a run holds", { states: { [held]: stateOf() }, feedback: { [held]: feedbackOf() }, entries: [{ ticket: { key: "A11-9" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "a11ign", url: held }] } } as unknown as Entry] }],
    ["a red-only pull request", { states: { [PULL]: stateOf({ reviews: [] }) }, feedback: { [PULL]: feedbackOf({ failing: ["gate"], failedAt: NOW - 30 * MIN }) } }],
    ["approved with no conflict", { states: { [PULL]: approved(60 * MIN) }, feedback: { [PULL]: feedbackOf({ approvedAtHead: true }) } }],
  ];
  for (const [name, over] of cases) await assertNothingFiled(name, over);
});

test("HEY-157: when the board cannot file or queue, the card is raised with the reason in its act", async () => {
  const cases: [string, Partial<World>, RegExp][] = [
    ["no createTicket", { hasCreate: false }, /^the board could not file a ticket for it: this instance's tracker cannot file tickets: /],
    ["a refusal", { create: "workspace is read-only" }, /^the board could not file a ticket for it: the tracker did not file the ticket: workspace is read-only: /],
    ["no queue", { hasQueue: false }, /^the board could not queue a ticket for it: this board cannot queue what it files: /],
    ["the daily cap", { dailyCap: 0 }, /^the board could not file a ticket for it: held by the daily cap of 0 agent-filed tickets: /],
    ["a queue refusal", { queue: "A11-9 is taken" }, /^the board filed HEY-901 but could not queue it: A11-9 is taken: /],
    ["a queue that throws", { queueThrows: true }, /^the board filed HEY-901 but could not queue it: the queue file is locked: /],
  ];
  for (const [name, over, act] of cases) await assertCard(name, over, act);
});

test("HEY-157: a tracker that is near its issue limit holds the hand-off and raises the card; a conflict card names the conflict", async () => {
  const scene = world({ states: { [PULL]: approved(60 * MIN) }, feedback: { [PULL]: CONFLICT }, hasCreate: false });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  assert.deepEqual(kinds(stateDirectory), [], "not due until 20 minutes after the first sighting");
  scene.now += 21 * MIN;
  saveUpkeep(stateDirectory, { countedAt: NOW, active: 240, limit: 250, archivedAt: null });
  scene.hasCreate = true;
  const { ctx: later } = boardOf(scene, stateDirectory);
  await sync(later);
  assert.match(cardOf(stateDirectory).act, /^the board could not file a ticket for it: the tracker is near or at its issue limit: /);
  assert.match(cardOf(stateDirectory).reason, /conflicts with main at abcdef1, approved$/);
  assert.equal(scene.filed.length, 0);
});

test("HEY-157: the daily cap counts the tickets the board filed today and the hand-offs together", async () => {
  const scene = world({ dailyCap: 1 });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  saveLedger(stateDirectory, withFiled(EMPTY_LEDGER, "stalled:x", { key: "A11-1", now: NOW, counted: true }));
  await sync(ctx);
  assert.equal(scene.filed.length, 0);
  assert.match(cardOf(stateDirectory).act, /held by the daily cap of 1 agent-filed tickets/);
});

test("HEY-157: after a queue refusal the next sweep queues the same key and files nothing", async () => {
  const scene = world({ queue: "the queue is paused" });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  assert.equal(scene.filed.length, 1);
  assert.match(cardOf(stateDirectory).act, /filed HEY-901 but could not queue it/);
  scene.queue = null;
  await sync(ctx);
  assert.equal(scene.filed.length, 1, "no second ticket");
  assert.deepEqual(scene.queued.map(({ keys }) => keys), [["HEY-901"], ["HEY-901"]]);
  assert.deepEqual(kinds(stateDirectory), []);
});

test("HEY-157: after a refusal to file the board tries again only after 30 minutes", async () => {
  const scene = world({ create: "HTTP 502" });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  scene.now += 10 * MIN;
  scene.create = null;
  await sync(ctx);
  assert.equal(scene.filed.length, 0, "held off, and the card stays");
  assert.match(cardOf(stateDirectory).act, /HTTP 502/);
  scene.now += 21 * MIN;
  await sync(ctx);
  assert.equal(scene.filed.length, 1);
});

test("HEY-157: three sweeps at one head file exactly one ticket for each case", async () => {
  await assertOneTicket({});
  await assertOneTicket({ states: { [PULL]: approved(60 * MIN) }, feedback: { [PULL]: CONFLICT } });
});

test("HEY-157: a ledger file removed between sweeps, with the tracker search finding the hand-off line, files none and queues the found key", async () => {
  const scene = world({ search: "finds", found: "HEY-777" });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  assert.equal(scene.filed.length, 0, "the search found the ticket from the first sweep");
  assert.deepEqual(scene.searched, [handOffLine(PULL, HEAD)]);
  assert.deepEqual(scene.queued.map(({ keys }) => keys), [["HEY-777"]]);
  scene.entries.length = 0;
  unlinkSync(join(stateDirectory, HAND_OFF_FILE));
  await sync(ctx);
  assert.equal(scene.filed.length, 0);
  assert.deepEqual(scene.queued.map(({ keys }) => keys), [["HEY-777"], ["HEY-777"]]);
});

test("HEY-157: a search that fails files nothing, raises no card and asks again at the next sweep", async () => {
  const scene = world({ search: "fails" });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  assert.deepEqual([scene.filed.length, kinds(stateDirectory)], [0, []]);
  scene.search = "none";
  await sync(ctx);
  assert.equal(scene.filed.length, 1);
});

test("HEY-157: a new head while the ticket is on the queue files none; after the ticket left the queue, a case that holds at the new head files one more", async () => {
  const scene = world();
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  assert.equal(scene.filed.length, 1);
  scene.states[PULL] = stateOf({ head: NEXT_HEAD, reviews: [{ author: REVIEWER, state: "CHANGES_REQUESTED", commit: NEXT_HEAD, at: NOW - 21 * MIN }], view: { reviews: [] } });
  scene.feedback[PULL] = feedbackOf({ head: NEXT_HEAD });
  await sync(ctx);
  assert.deepEqual([scene.filed.length, kinds(stateDirectory)], [1, []], "the run already works on the branch");
  scene.entries.length = 0;
  await sync(ctx);
  assert.equal(scene.filed.length, 2);
  assert.match(scene.filed[1]!.description, new RegExp(`${PULL}@${NEXT_HEAD}`));
});

test("HEY-157: once the run finished without naming the pull request, the card names the ticket and nothing is filed again at that head; a ready-pr that names it holds it", async () => {
  const scene = world();
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  scene.entries[0] = { ticket: { key: "HEY-901" }, phase: "finished", outcome: { kind: "checked", reason: "nothing" } } as unknown as Entry;
  await sync(ctx);
  assert.equal(scene.filed.length, 1);
  assert.match(cardOf(stateDirectory).act, /^the board handed it to HEY-901 at this head, and that run is over without a change: /);
  scene.entries[0] = { ticket: { key: "HEY-901" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "a11ign", url: PULL }] } } as unknown as Entry;
  await sync(ctx);
  assert.deepEqual(kinds(stateDirectory), [], "a ticket's own pull request has no card here");
});

test("HEY-157: a ledger that cannot be read hands off nothing and the card is raised as before", async () => {
  const scene = world();
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  writeFileSync(join(stateDirectory, HAND_OFF_FILE), "{ not json");
  await sync(ctx);
  assert.deepEqual([scene.filed.length, kinds(stateDirectory)], [0, ["ticketless-pull"]]);
  assert.match(cardOf(stateDirectory).act, /^no board action: /);
  assert.equal(readFileSync(join(stateDirectory, HAND_OFF_FILE), "utf8"), "{ not json", "the file is left as it was");
  assert.equal(existsSync(join(stateDirectory, `${HAND_OFF_FILE}.next`)), false);
});

test("HEY-157: a refusal to file is kept while a pull request cannot be read, so the board does not retry at once", async () => {
  const scene = world({ create: "HTTP 502" });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  const refused = loadHandOffs(stateDirectory)[`${PULL}@${HEAD}`];
  assert.equal(refused?.refused, "the tracker did not file the ticket: HTTP 502");
  const unread = { ...scene, states: { [PULL]: null } as unknown as World["states"] };
  const { ctx: blind } = boardOf(unread, stateDirectory);
  await sync(blind);
  assert.deepEqual(loadHandOffs(stateDirectory)[`${PULL}@${HEAD}`], refused, "the entry and its time to retry survive a sweep that could not read the pull request");
});

test("HEY-157: a sweep that never ends does not hold back the next one for good", async () => {
  const scene = world();
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  const hung = new Promise<null>(() => undefined);
  const codeHost = (ctx as unknown as OwnLoginHost).codeHost;
  const readOwnLogin = codeHost.readOwnLogin;
  codeHost.readOwnLogin = () => hung as Promise<unknown>;
  void sync(ctx);
  await sync(ctx);
  assert.deepEqual(kinds(stateDirectory), [], "the second sweep is skipped while the first runs");
  scene.now += 16 * MIN;
  codeHost.readOwnLogin = readOwnLogin;
  await sync(ctx);
  assert.equal(scene.filed.length, 1, "after 15 minutes the first sweep is taken for hung");
});

test("HEY-217: a pull request in a repository held for a transfer is not handed off here: nothing is filed or queued, and its ticketless-pull card stays", async () => {
  const scene = world({ holds: { a11ign: { kind: "transfer", reason: "moved", since: NOW, configured: REPOSITORY, movedTo: "hey-proxie/atomaut" } } });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  await sync(ctx);
  assert.deepEqual([scene.filed.length, scene.queued.length, kinds(stateDirectory)], [0, 0, ["ticketless-pull"]]);
});

test("HEY-217: a push hold on the repository does not stop the hand-off", async () => {
  const scene = world({ holds: { a11ign: { kind: "push", reason: "denied", since: NOW } } });
  const { ctx } = boardOf(scene);
  await sync(ctx);
  assert.deepEqual([scene.filed.length, scene.queued.length], [1, 1]);
});

test("HEY-217: a hand-off already begun for a pull request carries on when its repository becomes held for a transfer", async () => {
  const scene = world({ queue: "A11-9 is taken" });
  const { ctx, stateDir: stateDirectory } = boardOf(scene);
  await sync(ctx);
  const attempts = scene.queued.length;
  scene.queue = null;
  scene.holds = { a11ign: { kind: "transfer", reason: "moved", since: NOW, configured: REPOSITORY, movedTo: "hey-proxie/atomaut" } };
  await sync(boardOf(scene, stateDirectory).ctx);
  assert.deepEqual([scene.queued.length, scene.entries.length], [attempts + 1, 1]);
});
