/**
 * A claimed row whose holder herdr no longer lists, and the pure readings of a claim: its facts, its work at risk, and its changed files.
 */
import { afterEach, test } from "node:test";





import assert from "node:assert/strict";
import { decide } from "../tick/tick-decisions-and-flags.ts";





import { GONE_CONFIRM_MS, workAtRisk, fileMove, claimReading, claimFactsFrom, readClaim } from "../../claim-stall/stall-causes-and-claim-readings.ts";





import { claimStalledOrders } from "../../claims/claim-stall.ts";





import { forgetActivation } from "../../plugins/active.ts";





import { BRANCH, CEO_ORCH, GONE_LISTING, MIN, NOW, N_MIN, OPEN_PR, REPO, WT, ago, claim, host, tickWith, withOpenPr } from "./claim-stalled-fixture.ts";
import type { Agent, Facts, Stalls, World } from "./claim-stalled-fixture.types.ts";
import type { GoneMemory, OrderCause, WorktreeOf } from "./gone-holder.types.ts";




afterEach(() => forgetActivation());

/** The same listing, `worker-7` present: the ordinary case, unaffected. */
const PRESENT_LISTING = [...CEO_ORCH, { label: "worker-7", status: "working" }];
/** A PARTIAL listing (missing `orchestrator`): proves nothing about who else it left out (#2465). */
const PARTIAL_LISTING = [{ label: "ceo", status: "idle" }];

test("#2747 a session PRESENT in the listing is read exactly as if herdr were never asked: the same nudge, at the same clock", () => {
  const asked = tickWith({ commit: null }, [claim(N_MIN + 10)], { agents: PRESENT_LISTING });
  const unasked = tickWith({ commit: null }, [claim(N_MIN + 10)], { agents: null });
  assert.equal(asked.orders.length, 1);
  assert.deepEqual(asked.orders[0].prompt, unasked.orders[0].prompt, "presence changes nothing about the ordinary reading");
  assert.deepEqual(asked.memory, unasked.memory, "the memory this tick writes (the nudge, not a goneSince) is identical either way");
});

test("#2747 a session ABSENT from a COMPLETE listing, first tick: no order yet, but the tick IS a claimed row -- and remembers when it first saw this", () => {
  const first = tickWith({}, [claim(20)], { agents: GONE_LISTING });
  assert.deepEqual(first.orders, [], "not yet -- GONE_CONFIRM_MS has not elapsed since NOW, the first tick that noticed");
  assert.deepEqual(first.memory[2407], { session: "worker-7", goneSince: NOW }, "the FIRST tick's own clock is what gets carried forward");
});

test("#2747 still absent on a LATER tick, inside the confirm window: no order, and the ORIGINAL goneSince is kept, not bumped to now", () => {
  const memory = { 2407: { session: "worker-7", goneSince: ago(9) } };
  const still = tickWith({}, [claim(20)], { agents: GONE_LISTING, memory, now: NOW });
  assert.deepEqual(still.orders, [], "9 minutes of 10 (GONE_CONFIRM_MS)");
  assert.deepEqual(still.memory[2407], { session: "worker-7", goneSince: ago(9) }, "unchanged: this is not a fresh sighting");
});

test(`#2747 the GONE_CONFIRM_MS boundary: just under is still waiting, at or over releases (GONE_CONFIRM_MS = ${GONE_CONFIRM_MS}ms)`, () => {
  const justUnder = tickWith({}, [claim(20)], { agents: GONE_LISTING, memory: { 2407: { session: "worker-7", goneSince: NOW - GONE_CONFIRM_MS + 1 } } });
  assert.deepEqual(justUnder.orders, [], "one millisecond short");
  const atBoundary = tickWith({}, [claim(20)], { agents: GONE_LISTING, memory: { 2407: { session: "worker-7", goneSince: NOW - GONE_CONFIRM_MS } } });
  assert.equal(atBoundary.orders.length, 1);
  assert.equal(atBoundary.orders[0].release!.why, "gone");
  assert.equal(atBoundary.orders[0].release!.idleMinutes, null, "gone is not a measure of idleness: there is no one to idle");
  assert.match(atBoundary.orders[0].prompt, /RELEASE the claim on #2407 held by worker-7: worker-7 no longer exists in herdr's own listing/);
});

test("#2747 a PARTIAL listing neither STARTS the confirm clock nor RESETS it, and never confirms a release no matter how stale the memory is", () => {
  const noMemoryYet = tickWith({}, [claim(20)], { agents: PARTIAL_LISTING });
  assert.deepEqual(noMemoryYet.orders, [], "a plain moving row, same as an unasked herdr");
  assert.equal(noMemoryYet.memory[2407], undefined, "a partial listing writes nothing -- there is nothing to hold onto yet");
  const staleMemory = { 2407: { session: "worker-7", goneSince: ago(999) } };
  const stillPartial = tickWith({}, [claim(20)], { agents: PARTIAL_LISTING, memory: staleMemory });
  assert.deepEqual(stillPartial.orders, [], "999 minutes past GONE_CONFIRM_MS, and STILL not released: a partial listing cannot confirm anything");
  assert.deepEqual(stillPartial.memory[2407], { session: "worker-7", goneSince: ago(999) }, "carried forward untouched, not reset to now either");
});

test("#2747 the session REAPPEARING clears the memory: a complete listing that shows it again is definitive, whatever the stale goneSince said", () => {
  const memory = { 2407: { session: "worker-7", goneSince: ago(5) } };
  const back = tickWith({ commit: null }, [claim(20)], { agents: PRESENT_LISTING, memory });
  assert.deepEqual(back.orders, [], "an ordinary moving row again");
  assert.equal(back.memory[2407], undefined, "the goneSince memory is dropped: a stall (or a fresh disappearance) is a first reading again");
});

/** A COMPLETE listing in which `worker-7`'s workspace survives its agent: herdr's `unknown` is "no agent detected". */
const AGENTLESS_LISTING = [...CEO_ORCH, { label: "worker-7", status: "unknown" }];

test("#2863 a holder listed with status `unknown` reads as absent: vacating on the first tick, released as gone after GONE_CONFIRM_MS", () => {
  const first = tickWith({}, [claim(300)], { agents: AGENTLESS_LISTING });
  assert.deepEqual(first.orders, [], "not yet -- the clock starts now");
  assert.deepEqual(first.memory[2407], { session: "worker-7", goneSince: NOW }, "the same memory a closed workspace writes");
  const memory = { 2407: { session: "worker-7", goneSince: NOW - GONE_CONFIRM_MS } };
  const matured = tickWith({}, [claim(300)], { agents: AGENTLESS_LISTING, memory });
  assert.equal(matured.orders.length, 1);
  assert.equal(matured.orders[0].release!.why, "gone");
});

function assertLiveHolderIsNudged(status: string) {
  const memory = { 2407: { session: "worker-7", goneSince: NOW - GONE_CONFIRM_MS } };
  const live = tickWith({ commit: null }, [claim(N_MIN + 10)], { agents: [...CEO_ORCH, { label: "worker-7", status }], memory });
  assert.equal(live.orders.length, 1, status);
  assert.equal(live.orders[0].release, undefined, `${status}: a live session is nudged, not released`);
  assert.equal((live.memory[2407] as GoneMemory | undefined)?.goneSince, undefined, `${status}: reappearing with an agent drops the clock`);
}

test("#2863 POSITIVE CONTROL: the same fixture with the holder idle/working/done stays a nudge, never gone", () => {
  for (const status of ["idle", "working", "done"]) {
    assertLiveHolderIsNudged(status);
  }
});

test("#2863 a holder that goes `unknown` and then returns to a live status resets the clock", () => {
  const memory = { 2407: { session: "worker-7", goneSince: ago(9) } };
  const back = tickWith({}, [claim(20)], { agents: [...CEO_ORCH, { label: "worker-7", status: "working" }], memory });
  assert.deepEqual(back.orders, []);
  assert.equal(back.memory[2407], undefined, "the goneSince is dropped");
  const again = tickWith({}, [claim(20)], { agents: AGENTLESS_LISTING, memory: back.memory });
  assert.deepEqual(again.memory[2407], { session: "worker-7", goneSince: NOW }, "a fresh first sighting, not the old clock");
});

test("#2863 a PARTIAL listing with the holder agentless still proves nothing: listingIsComplete is asked first", () => {
  const partial = [{ label: "ceo", status: "idle" }, { label: "worker-7", status: "unknown" }];
  const none = tickWith({}, [claim(20)], { agents: partial });
  assert.deepEqual(none.orders, []);
  assert.equal(none.memory[2407], undefined, "nothing started");
  const stale = tickWith({}, [claim(20)], { agents: partial, memory: { 2407: { session: "worker-7", goneSince: ago(999) } } });
  assert.deepEqual(stale.orders, [], "and nothing confirmed either");
});

const goneFor = (minutes: number) => ({ 2407: { session: "worker-7", goneSince: ago(minutes) } });
/**
 * Idle holders are the idle-watch overlay's business, so a test of this reading asks only that they are not released.
 * @param agents herdr's listing of the sessions
 * @param goneSince when the holder was first seen gone, in ms, or `null`
 */
const readWith = (agents: Agent[], goneSince: number | null) => claimReading(withOpenPr(),
  { now: NOW, restartAt: null, nudge: null, agents, goneSince, idleSince: null });

test("#3048 a holder GONE from a COMPLETE listing for GONE_CONFIRM_MS, with an open PR and no merge, is a `gone` release that NAMES the PR", () => {
  const reading = readWith(GONE_LISTING, NOW - GONE_CONFIRM_MS);
  assert.deepEqual(reading, { kind: "release", why: "gone", lastMoveAt: null, idleMs: null, nudgedAt: null, since: NOW - GONE_CONFIRM_MS, openPrs: [9] });
});

test("#3048 POSITIVE CONTROLS: a PRESENT holder (any live status) is still `pr-owned`; an INCOMPLETE listing and a short absence do not release", () => {
  for (const status of ["idle", "working", "done", "blocked"]) {
    const present = [...CEO_ORCH, { label: "worker-7", status }];
    assert.ok(!["release", "vacating"].includes(readWith(present, NOW - GONE_CONFIRM_MS).kind), `${status}: presence is positive evidence, whatever goneSince says`);
  }
  assert.equal(readWith([...CEO_ORCH, { label: "worker-7", status: "working" }], NOW - GONE_CONFIRM_MS).kind, "pr-owned");
  assert.equal(readWith(PARTIAL_LISTING, null).kind, "pr-owned", "partial listing, nothing remembered: nothing learned");
  assert.notEqual(readWith(PARTIAL_LISTING, NOW - 999 * MIN).kind, "release", "partial listing, however stale the memory: never confirms");
  assert.deepEqual(readWith(GONE_LISTING, NOW - GONE_CONFIRM_MS + 1), { kind: "vacating", since: NOW - GONE_CONFIRM_MS + 1 }, "one millisecond short");
  assert.deepEqual(readWith(GONE_LISTING, null), { kind: "vacating", since: NOW }, "first sighting starts the clock");
  assert.equal(readWith(null as unknown as Agent[], NOW - GONE_CONFIRM_MS).kind, "pr-owned", "herdr could not be asked: silence is never gone");
});

test("#3048 a gone holder with NO open PR releases exactly as #2747 pinned: no `openPrs` on the reading, no answer on the order", () => {
  const none = { ...withOpenPr(), openPrs: 0, ownPrs: [] } as Facts;
  const reading = claimReading(none, { now: NOW, restartAt: null, nudge: null, agents: GONE_LISTING, goneSince: NOW - GONE_CONFIRM_MS, idleSince: null });
  assert.deepEqual(reading, { kind: "release", why: "gone", lastMoveAt: null, idleMs: null, nudgedAt: null, since: NOW - GONE_CONFIRM_MS });
  const [order] = claimStalledOrders([{ facts: none, reading }], NOW);
  assert.equal(order.release!.answer, undefined, "it goes back to the pool by the ordinary decline");
  assert.equal("openPrs" in order.release!, false);
});

test("#3048 the tick: the order carries the PR and the ANSWER, and the claim is remembered as gone until it lands", () => {
  const memory = () => goneFor(GONE_CONFIRM_MS / MIN);
  const tick = tickWith({}, [claim(600)], { agents: GONE_LISTING, memory: memory(), prs: [OPEN_PR] });
  assert.equal(tick.orders.length, 1, "released, not `pr-owned`");
  assert.deepEqual([tick.orders[0].release!.why, tick.orders[0].release!.answer, tick.orders[0].release!.openPrs], ["gone", "product-manager", [9]]);
  assert.match(tick.orders[0].prompt, /RELEASE the claim on #2407 held by worker-7: worker-7 no longer exists in herdr's own listing, and #9 is still open/);
  assert.deepEqual(tick.memory[2407], { session: "worker-7", goneSince: ago(GONE_CONFIRM_MS / MIN) }, "the clock is carried, as for any gone claim");
  const present = tickWith({}, [claim(600)], { agents: PRESENT_LISTING, memory: memory(), prs: [OPEN_PR] });
  assert.deepEqual(present.orders, [], "CONTROL: the same fixture with the holder listed is `pr-owned`, and says nothing");
  const noPr = tickWith({}, [claim(600)], { agents: GONE_LISTING, memory: memory() });
  assert.equal(noPr.orders[0].release!.answer, undefined, "CONTROL: the same fixture with no PR is the pool release");
});

test("#2470 claimReading is pure in its inputs: an UNDELIVERED `nudged` row keeps offering its key, a delivered one goes quiet", () => {
  const facts = { row: 1, session: "s", claimedAt: ago(1000), branch: BRANCH, worktree: WT, comment: null, commit: () => null, push: () => null,
    file: () => null, work: () => ({ state: "none", dirty: 0, unpushed: 0 }), openPrs: 0, mergedPr: null, waiting: null, blockedBy: [] } as Facts;
  const undelivered = readClaim(facts, { now: NOW, restartAt: null, nudge: { nudgedAt: NOW - MIN, deliveredAt: null }, agents: null, goneSince: null, idleSince: null });
  assert.equal(undelivered.kind, "nudged");
  assert.equal(claimStalledOrders([{ facts, reading: undelivered }], NOW).length, 1);
  assert.equal(claimStalledOrders([{ facts, reading: undelivered }], NOW + 90 * MIN).length, 1, "however long it has been offered");
  const delivered = readClaim(facts, { now: NOW, restartAt: null, nudge: { nudgedAt: NOW - MIN, deliveredAt: NOW - MIN }, agents: null, goneSince: null, idleSince: null });
  assert.equal(delivered.kind, "nudged");
  assert.equal(claimStalledOrders([{ facts, reading: delivered }], NOW).length, 0, "delivered: it is not sent a second time");
  assert.equal(claimReading({ ...facts, openPrs: 1 }, { now: NOW, restartAt: null, nudge: null, agents: null, goneSince: null, idleSince: null }).kind, "pr-owned");
  assert.equal(claimStalledOrders(undefined, NOW).length, 0, "omitted readings mean none");
});

test("#2470 decide() carries the orders, keeps them through a drain, and an OMITTED `claimStalls` changes nothing", () => {
  const { orders } = tickWith({ commit: null }, [claim(N_MIN + 200)]);
  const base = decide({ prs: [], readyRows: [] });
  const withStall = decide({ prs: [], readyRows: [], claimStalls: orders as unknown as Stalls });
  assert.equal(withStall.length, base.length + 1);
  assert.ok(withStall.some((o: OrderCause) => o.cause === "claim-stalled"));
  const drained = decide({ prs: [], readyRows: [], claimStalls: orders as unknown as Stalls, drain: true });
  assert.ok(drained.some((o: OrderCause) => o.cause === "claim-stalled"), "a drain does not withhold work in flight");
});

test("#2470 workAtRisk: dirty and unpushed are each enough, `none` needs both zero, and unreadable is its own answer", () => {
  const at = (w: World) => workAtRisk(host(w).io, { worktree: WT, branch: BRANCH, repo: REPO });
  assert.equal(at({}).state, "none");
  assert.equal(at({ unpushed: 1 }).state, "at-risk");
  assert.equal(at({ dirty: [{ file: "a", ago: 1 }] }).state, "at-risk");
  assert.equal(at({ broken: 1 }).state, "unknown", "a git that fails is not a clean tree");
  const noTree = workAtRisk(host({ worktreeExists: false, refExists: false }).io, { worktree: WT, branch: BRANCH, repo: REPO });
  assert.equal(noTree.state, "none", "no worktree and no branch on this host: nothing to lose");
  const ghost = workAtRisk(host({ worktreeExists: false, unpushed: 3 }).io, { worktree: WT, branch: BRANCH, repo: REPO });
  assert.deepEqual([ghost.state, ghost.unpushed], ["at-risk", 3], "no worktree but a local branch holding unpushed commits");
});

test("#2470 fileMove reads the newest changed file's mtime, skips a deleted one, and never lists an unbounded tree", () => {
  const fakeHost = host({ dirty: [{ file: "a.mjs", ago: 50 }, { file: "b.mjs", ago: 20 }] });
  assert.equal(fileMove(fakeHost.io, WT), ago(20));
  assert.equal(fileMove(host({}).io, WT), null, "a clean tree has no changed file");
  const deleted = { git: () => ({ status: 0, out: " D gone.mjs\0R  new.mjs\0old.mjs\0" }), exists: () => true, mtime: () => null };
  assert.equal(fileMove(deleted, WT), null, "a deleted file has no mtime, and a rename's old name is not read as a path");
});

test("#2470 claimFactsFrom reports a row it cannot evaluate rather than throwing, and resolves the recorded worktree against the repo", () => {
  const fakeHost = host({ commit: null });
  const input = { row: 2407, session: "worker-7", waiting: null, blockedBy: [], comments: [claim(50)], openPrs: [], mergedPrs: null, repo: REPO };
  const facts = claimFactsFrom(input, fakeHost.io) as WorktreeOf;
  assert.equal(facts.worktree, WT, "`../wt-2407` resolved against the checkout the gate runs from");
  assert.ok("skip" in claimFactsFrom({ ...input, comments: [] }, fakeHost.io));
});
