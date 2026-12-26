// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host, the reviewer, herdr and the clock are fakes; nothing is spawned
/**
 * HEY-329: a finished run's green pull request, or one whose check list cannot be read whole, with no reviewer for 30 minutes is one `needs_attention` item with the reason.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { healthOf, queueOf } from "../../mcp/board/board-cases.test.support.ts";
import { loadSignals } from "../board-signals/store.ts";
import { SOURCES } from "../board-signals/sweep.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { loadReviewerGate, REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import { reviewLabel } from "../pool-reviewers/pool-reviewers.ts";
import { syncUnreviewedGreens, UNREVIEWED_MS } from "./sweep.ts";
import type { BoardOver } from "./sweep.types.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";

const REPO = "a11ign/nbl-ui-netbox";
const HEAD = "a".repeat(40);
const MINUTE = 60_000;
const GREEN_AT = 1_000_000;
const CUT = "the check list could not be read whole: HTTP 502";

/** A board whose finished run NBF-1 holds pull request 1: open, green and unreviewed, its newest check completed at {@link GREEN_AT}, with `pull` laid on the pull request, `view` on its view and `completed` as that time, and `withoutCompletion` for a check that says none. */
async function board({ pull = {}, view = {}, completed = GREEN_AT, withoutCompletion = false }: BoardOver = {}) {
  await loadReviewerGate();
  const clock = { ms: GREEN_AT };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => clock.ms });
  const host = createFakeCodeHost("worker-bot");
  const checkEvents = withoutCompletion ? [] : [{ name: "gate", event: "completed", at: completed }];
  const { url } = host.seedPull(REPO, 1, { head: HEAD, settled: true, trust: "inside", view: { state: "OPEN", isDraft: false, checkEvents, ...view }, ...pull });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as const;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 0, outcome, pullStates: { [url]: "open" } }] });
  const context = newPoolContext(fixture.store, { settings: fixture.settings, source: createFakeTracker(), ...programStandIns(), hook: { node: "/node", bin: "/bin.ts" }, herdr: fixture.herdr.run, hostFile: "/work/.agent-org/host.json", now: () => clock.ms,
    codeHost: host, restartReads: { bootId: () => "boot-1", herdrStart: () => "1" }, reviewer });
  const sweptAt = async (ms: number, on: PoolContext = context) => {
    clock.ms = ms;
    await syncUnreviewedGreens(on, async () => [REPO]);
    return loadSignals(on.settings.stateDir);
  };
  return { ctx: context, clock, url, host, sweptAt };
}

testEach("HEY-329: a green head and a cut list are each listed after 30 minutes and not at 29", [
  { name: "green", over: {}, why: "no reviewer started, and the board recorded no reason", act: "" },
  { name: "cut", over: { pull: { settled: false }, view: { checksCut: CUT } } satisfies BoardOver, why: CUT, act: "; nothing starts by itself until the list can be read whole" },
], async ({ over, why, act }) => {
  const { url, sweptAt } = await board(over);
  assert.deepEqual(await sweptAt(GREEN_AT + UNREVIEWED_MS - MINUTE), []);
  const signals = await sweptAt(GREEN_AT + UNREVIEWED_MS);
  assert.deepEqual(signals, [{ kind: "unread-pull", key: "NBF-1", target: url, since: GREEN_AT, reason: `a11ign/nbl-ui-netbox #1 has had no reviewer at aaaaaaaa for 30 min: ${why}`, act: `call review(pull: "${url}", confirm: true), which reads the checks afresh${act}` }]);
  const listed = attentionItems({ asks: [], queue: queueOf([]), health: healthOf({}), signals }, GREEN_AT + UNREVIEWED_MS);
  assert.deepEqual(listed.map(({ kind, lane }) => [kind, lane]), [["unread-pull", "watching"]]);
});

testEach("HEY-329: the reason says what the board recorded", [
  { name: "a refused start", record: (context: PoolContext, url: string) => context.reviewerMemory.refusals.set(`${url}@${HEAD}`, { reason: "herdr refused", count: 1 }), why: "the reviewer's start was refused: herdr refused" },
  { name: "a refused head with no words", record: (context: PoolContext, url: string) => context.refusedHeads.add(`${url}@${HEAD}`), why: "the reviewer's start was refused" },
  { name: "no room", record: (context: PoolContext, url: string) => context.fit.waits.set(reviewLabel(url), {} as never), why: "the reviewer waits for room on the host" },
], async ({ record, why }) => {
  const { ctx, url, sweptAt } = await board();
  record(ctx, url);
  const [item] = await sweptAt(GREEN_AT + UNREVIEWED_MS);
  assert.ok(item.reason.endsWith(`for 30 min: ${why}`), item.reason);
});

testEach("HEY-329: nothing is listed for a head that owes no reviewer", [
  { name: "a red head", over: { pull: { settled: false } } satisfies BoardOver },
  { name: "a posted review", over: { pull: { reviews: [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: 1 }] } } satisfies BoardOver },
  { name: "a draft", over: { view: { isDraft: true } } satisfies BoardOver },
  { name: "an outside author", over: { pull: { trust: "outside" } } satisfies BoardOver },
  { name: "a merged pull request", over: { view: { state: "MERGED" } } satisfies BoardOver },
], async ({ over }) => {
  const { sweptAt } = await board(over);
  assert.deepEqual(await sweptAt(GREEN_AT + UNREVIEWED_MS), []);
});

test("HEY-329: a started reviewer and a board with no reviewer clear the item, and a state that cannot be read keeps it", async () => {
  const { ctx, url, host, sweptAt } = await board();
  const later = GREEN_AT + UNREVIEWED_MS;
  const listed = await sweptAt(later);
  assert.equal(listed.length, 1);
  const read = host.readReviewState;
  host.readReviewState = async () => null;
  assert.deepEqual(await sweptAt(later + MINUTE), listed);
  host.readReviewState = read;
  assert.deepEqual(await sweptAt(later, { ...ctx, reviewer: undefined }), []);
  const swept = await sweptAt(later);
  assert.equal(swept.length, 1);
  ctx.reviewerStarted.add(`${url}@${HEAD}`);
  assert.deepEqual(await sweptAt(later), []);
});

test("HEY-329: with no completion time, the 30 minutes count from the first sweep that saw the head", async () => {
  const { sweptAt } = await board({ withoutCompletion: true });
  const first = GREEN_AT + 5 * UNREVIEWED_MS;
  assert.deepEqual(await sweptAt(first), []);
  const swept = await sweptAt(first + UNREVIEWED_MS);
  assert.equal(swept[0].since, first);
});

test("HEY-329: the board's sweep runs the source before the stalls", () => {
  const names = SOURCES.map(({ name }) => name);
  assert.ok(names.includes("unreviewed greens") && names.indexOf("unreviewed greens") < names.indexOf("stalls"));
});
