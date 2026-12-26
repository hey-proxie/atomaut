// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git, herdr, the code host, the reviewer and the clock are fakes; the one checkout with real git is in `sweep.e2e.test.ts`
/**
 * HEY-262: a pull request whose head cannot be checked out for its reviewer is one `needs_attention` item once it has been so for 15 minutes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { contextOf, HEAD, MINUTE, REPO, signalsOf, URL_1 } from "./sweep.test.support.ts";
import type { PullRead } from "../board-view/pull-review-state.types.ts";
import { SOURCES } from "../board-signals/sweep.ts";
import { reviewNewHeads } from "../pool-reviewers/pool-reviewers.ts";
import { CHECKOUT_REFUSED_MS, syncReviewCheckouts } from "./sweep.ts";

const REFUSAL = "no review checkout for PR #1 at /reviews/reviewer-1 (fatal: one)";

const read = (over: Partial<PullRead> = {}): PullRead => ({ head: HEAD, settled: true, reviewing: false, verdict: null, earlier: null, refusal: REFUSAL, unposted: null, ...over });

/** The signals after a refused checkout first seen at 0, then `next` read at 10 minutes (undefined: no longer read), then the same refusal read again at the 15th minute. */
async function afterRead(next: PullRead | undefined) {
  const { ctx, clock } = await contextOf();
  const at = (ms: number, pull: PullRead | undefined) => {
    clock.ms = ms;
    if (pull === undefined) ctx.pullReads.delete(URL_1);
    else ctx.pullReads.set(URL_1, pull);
    syncReviewCheckouts(ctx);
    return signalsOf(ctx);
  };
  at(0, read());
  at(10 * MINUTE, next);
  return at(15 * MINUTE, read({ head: next?.head ?? HEAD }));
}

test("HEY-262: the 15-minute clock stands while the same head is refused, whatever the words, and while no start was tried", async () => {
  const plain = await afterRead(read());
  assert.equal(plain.length, 1);
  const otherWords = await afterRead(read({ refusal: REFUSAL.replace("one", "two") }));
  assert.equal(otherWords.length, 1);
  const noRefusal = await afterRead(read({ refusal: null }));
  assert.equal(noRefusal.length, 1);
  const changesRequested = await afterRead(read({ verdict: "changes requested" }));
  assert.equal(changesRequested.length, 1, "a re-review's checkout that fails counts too");
});

test("HEY-262: a new head, a live reviewer, a verdict, another refusal or a pull request no longer read ends the clock", async () => {
  const ends: [string, PullRead | undefined][] = [
    ["a new head", read({ head: "b".repeat(40) })],
    ["a live reviewer", read({ refusal: null, reviewing: true })],
    ["a verdict", read({ refusal: null, verdict: "approved" })],
    ["another refusal", read({ refusal: "no reviewer for it: herdr did not list the session" })],
    ["no longer read", undefined],
  ];
  for (const [name, next] of ends) assert.deepEqual(await afterRead(next), [], name);
});

test("HEY-262: the item names the last refusal's words and is keyed to the ticket whose run holds the pull request", async () => {
  const { ctx, clock, fixture } = await contextOf();
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: URL_1 }] } as const;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 0, outcome, pullStates: { [URL_1]: "open" } }] });
  ctx.pullReads.set(URL_1, read());
  syncReviewCheckouts(ctx);
  clock.ms = CHECKOUT_REFUSED_MS;
  ctx.pullReads.set(URL_1, read({ refusal: REFUSAL.replace("one", "two") }));
  syncReviewCheckouts(ctx);
  const [item] = signalsOf(ctx);
  assert.equal(item.key, "NBF-1");
  assert.match(item.reason, /fatal: two\)$/);
});

test("HEY-275: a checkout whose packages could not be installed is an item too, in its own words", async () => {
  const { ctx, clock } = await contextOf();
  ctx.pullReads.set(URL_1, read({ refusal: "no review dependencies for PR #1 at /reviews/reviewer-1 (`pnpm install` failed)" }));
  syncReviewCheckouts(ctx);
  clock.ms = CHECKOUT_REFUSED_MS;
  syncReviewCheckouts(ctx);
  const [item] = signalsOf(ctx);
  assert.equal(item.reason, "a11ign/nbl-ui-netbox #1 is not reviewed: its checkout's packages could not be installed for 15 min: no review dependencies for PR #1 at /reviews/reviewer-1 (`pnpm install` failed)");
  assert.match(item.act, /^no board action: .*; run the install the reason names in that checkout to see why it fails$/);
});

test("HEY-262: a restarted board clears an item its earlier start left", async () => {
  const { ctx, clock } = await contextOf();
  ctx.pullReads.set(URL_1, read());
  syncReviewCheckouts(ctx);
  clock.ms = CHECKOUT_REFUSED_MS;
  syncReviewCheckouts(ctx);
  assert.equal(signalsOf(ctx).length, 1);
  syncReviewCheckouts({ ...ctx, pullReads: new Map() });
  assert.deepEqual(signalsOf(ctx), []);
});

test("HEY-262: the board's sweep runs the source before the stalls, which leaves out what it names", async () => {
  const names = SOURCES.map(({ name }) => name);
  assert.ok(names.includes("review checkouts") && names.indexOf("review checkouts") < names.indexOf("stalls"));
  const { ctx, clock } = await contextOf();
  ctx.pullReads.set(URL_1, read());
  const source = SOURCES[names.indexOf("review checkouts")];
  await source.sync(ctx);
  clock.ms = CHECKOUT_REFUSED_MS;
  await source.sync(ctx);
  assert.equal(signalsOf(ctx)[0].target, URL_1);
});

test("HEY-262: a fresh restart whose checkout is refused is seen as a first start is", async () => {
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: HEAD, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  let isBroken = false;
  const checkingOut: typeof reviewer = { ...reviewer, start: async (ref, brief, how) => {
    if (!isBroken) return reviewer.start(ref, brief, how);
    await reviewer.close(ref);
    return { refusal: REFUSAL };
  } };
  const { ctx, clock } = await contextOf({ reviewer: checkingOut, codeHost: host });
  await reviewNewHeads(ctx);
  isBroken = true;
  reviewer.wrote({ pr: url, head: HEAD }, null);
  const sweptAt = async (ms: number) => {
    clock.ms = ms;
    await reviewNewHeads(ctx);
    syncReviewCheckouts(ctx);
    return signalsOf(ctx);
  };
  for (const ms of [MINUTE, 4 * MINUTE, 7 * MINUTE]) await sweptAt(ms);
  assert.equal(ctx.pullReads.get(url)?.refusal, REFUSAL);
  const refusedLater = await sweptAt(7 * MINUTE + CHECKOUT_REFUSED_MS);
  assert.equal(refusedLater.length, 1);
});
