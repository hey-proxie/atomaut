/**
 * Split out of `src/work-gate-claim-stalled.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { decide } from "./work-gate/tick/tick-decisions-and-flags.ts";
import {
  claimRecordComment, declineRow, claimWithWorktree, worktreeTargetReason, worktreeFlagsReason,
  implicitAdoptSession, predecessorLivenessUnknown, predecessorGoneReading,
  recordPredecessorGone,
} from "./row-claim.ts";
import {
  GONE_CONFIRM_MS, workAtRisk, fileMove, claimReading, claimFactsFrom, readClaim,
} from "./claim-stall/stall-causes-and-claim-readings.ts";
import { claimStalledOrders } from "./claim-stall.ts";
import { forgetActivation } from "./plugins/active.ts";

import {
  AGENTLESS_LISTING, BRANCH, CEO_ORCH, GONE_LISTING, MIN, NOOP_RECORD_GONE, NOW, NO_STATUS,
  N_MIN, OPEN_PR, PARTIAL_LISTING, PRESENT_LISTING, RECORD, REPO, WT, ago, claim, goneFor, host,
  iso, readWith, releaseBoard, row, tickWith, withOpenPr,
} from "./work-gate-claim-stalled.test.support.ts";
import type { Agent, Facts, Stalls, World } from "./work-gate-claim-stalled.test.support.ts";

afterEach(() => forgetActivation());

test("#2470 (8) a claim whose row has an OPEN blockedBy edge and whose holder holds nothing is released at once, naming the edge", () => {
  const blocked = tickWith({ commit: null, refExists: false, worktreeExists: false }, [claim(20)], { blockedBy: [2258] });
  assert.equal(blocked.orders.length, 1);
  assert.equal(blocked.orders[0].release!.why, "blocked");
  assert.deepEqual(blocked.orders[0].release!.edges, [2258]);
  assert.match(blocked.orders[0].prompt, /blocked by #2258/);
});

test("#2470 (8) POSITIVE CONTROLS: the same row with UNPUSHED work, with a DIRTY tree, or with an unreadable one is NOT released", () => {
  const args = { blockedBy: [2258] };
  assert.equal(tickWith({ unpushed: 2 }, [claim(20)], args).orders.length, 0, "unpushed commits");
  assert.equal(tickWith({ dirty: [{ file: "a.mjs", ago: 3000 }] }, [claim(20)], args).orders.length, 0, "a dirty file");
  assert.equal(tickWith({ broken: 128 }, [claim(20)], args).orders.length, 0, "git that will not answer");
  assert.equal(tickWith({}, [claim(20)], args).orders.length, 1, "control: a clean, pushed tree IS released");
});

test("#2470 (8) a row whose edge has CLEARED is not a candidate, and a holder BUSY elsewhere is still released from THIS row", () => {
  const closed = row(2407, ["in-progress", "session:worker-7"], { blockedBy: { nodes: [{ number: 2258, state: "CLOSED" }] } });
  assert.deepEqual(tickWith({}, [claim(20)], { rows: [closed] }).orders, [], "a closed edge is no edge, and the row is 20 minutes old");
  const busy = tickWith({}, [claim(20)], { blockedBy: [2258], rows: [row(2407), row(2600, ["in-progress", "session:worker-7"])] });
  assert.equal(busy.orders.filter((o) => o.release?.row === 2407).length, 1, "the signal is the row, as everywhere in this row");
});

test("#2470 (10) a MERGED `Closes: none` pull request on the claimed branch releases the claim and asks product-manager", () => {
  const merged = [{ number: 2497, headRefName: BRANCH, mergedAt: iso(ago(30)) }];
  const { orders } = tickWith({ commit: 40, push: 40 }, [claim(600)], { merged });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].release!.why, "merged");
  assert.equal(orders[0].release!.answer, "product-manager", "the gate sets the answer at the merge, not by hand");
  assert.equal(orders[0].release!.mergedPr, 2497);
});

test("#2470 (10) POSITIVE CONTROLS: a second open PR, unpushed work, a PR merged BEFORE the claim, or a different branch's do not release", () => {
  const merged = [{ number: 2497, headRefName: BRANCH, mergedAt: iso(ago(30)) }];
  assert.equal(tickWith({}, [claim(600)], { merged, prs: [{ number: 9, headRefName: `${BRANCH}b-2407` }] }).orders.length, 0, "a second open PR for the row");
  assert.equal(tickWith({ unpushed: 1 }, [claim(600)], { merged }).orders.filter((o) => o.release).length, 0, "unpushed work");
  assert.equal(tickWith({}, [claim(600)], { merged: [{ ...merged[0], mergedAt: iso(ago(700)) }] }).orders.filter((o) => o.release).length, 0, "merged before this claim");
  assert.equal(tickWith({}, [claim(600)], { merged: [{ ...merged[0], headRefName: "agent/other-1" }] }).orders.filter((o) => o.release).length, 0, "another branch's PR");
  assert.equal(tickWith({}, [claim(600)], { merged }).orders.filter((o) => o.release).length, 1, "control: the same fixture, clean, IS released");
});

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

test("#2863 a holder listed with status `unknown` reads as absent: vacating on the first tick, released as gone after GONE_CONFIRM_MS", () => {
  const first = tickWith({}, [claim(300)], { agents: AGENTLESS_LISTING });
  assert.deepEqual(first.orders, [], "not yet -- the clock starts now");
  assert.deepEqual(first.memory[2407], { session: "worker-7", goneSince: NOW }, "the same memory a closed workspace writes");
  const memory = { 2407: { session: "worker-7", goneSince: NOW - GONE_CONFIRM_MS } };
  const matured = tickWith({}, [claim(300)], { agents: AGENTLESS_LISTING, memory });
  assert.equal(matured.orders.length, 1);
  assert.equal(matured.orders[0].release!.why, "gone");
});

test("#2863 POSITIVE CONTROL: the same fixture with the holder idle/working/done stays a nudge, never gone", () => {
  for (const status of ["idle", "working", "done"]) {
    const memory = { 2407: { session: "worker-7", goneSince: NOW - GONE_CONFIRM_MS } };
    const live = tickWith({ commit: null }, [claim(N_MIN + 10)], { agents: [...CEO_ORCH, { label: "worker-7", status }], memory });
    assert.equal(live.orders.length, 1, status);
    assert.equal(live.orders[0].release, undefined, `${status}: a live session is nudged, not released`);
    assert.equal((live.memory[2407] as { goneSince?: number } | undefined)?.goneSince, undefined, `${status}: reappearing with an agent drops the clock`);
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

test("#3048 a holder GONE from a COMPLETE listing for GONE_CONFIRM_MS, with an open PR and no merge, is a `gone` release that NAMES the PR", () => {
  const reading = readWith(GONE_LISTING, NOW - GONE_CONFIRM_MS);
  assert.deepEqual(reading, { kind: "release", why: "gone", lastMoveAt: null, idleMs: null, nudgedAt: null, since: NOW - GONE_CONFIRM_MS, openPrs: [9] });
});

test("#3048 POSITIVE CONTROLS: a PRESENT holder (any live status) is still `pr-owned`; an INCOMPLETE listing and a short absence do not release", () => {
  for (const status of ["idle", "working", "done", "blocked"]) {
    const present = [...CEO_ORCH, { label: "worker-7", status }];
    // `idle` is the #2999 overlay's own business (an `idle-watch`), which is why this asks "not gone" rather than "exactly `pr-owned`".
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
  const reading = claimReading(none, { now: NOW, restartAt: null, nudge: null, agents: GONE_LISTING, goneSince: NOW - GONE_CONFIRM_MS });
  assert.deepEqual(reading, { kind: "release", why: "gone", lastMoveAt: null, idleMs: null, nudgedAt: null, since: NOW - GONE_CONFIRM_MS });
  const [order] = claimStalledOrders([{ facts: none, reading }], NOW);
  assert.equal(order.release!.answer, undefined, "it goes back to the pool by the ordinary decline");
  assert.equal("openPrs" in order.release!, false);
});

test("#3048 the tick: the order carries the PR and the ANSWER, and the claim is remembered as gone until it lands", () => {
  const memory = () => goneFor(GONE_CONFIRM_MS / MIN); // each call starts from a memory of its own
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
  const undelivered = readClaim(facts, { now: NOW, restartAt: null, nudge: { nudgedAt: NOW - MIN, deliveredAt: null } });
  assert.equal(undelivered.kind, "nudged");
  assert.equal(claimStalledOrders([{ facts, reading: undelivered }], NOW).length, 1);
  assert.equal(claimStalledOrders([{ facts, reading: undelivered }], NOW + 90 * MIN).length, 1, "however long it has been offered");
  const delivered = readClaim(facts, { now: NOW, restartAt: null, nudge: { nudgedAt: NOW - MIN, deliveredAt: NOW - MIN } });
  assert.equal(delivered.kind, "nudged");
  assert.equal(claimStalledOrders([{ facts, reading: delivered }], NOW).length, 0, "delivered: it is not sent a second time");
  assert.equal(claimReading({ ...facts, openPrs: 1 }, { now: NOW, restartAt: null, nudge: null }).kind, "pr-owned");
  assert.equal(claimStalledOrders(undefined, NOW).length, 0, "omitted readings mean none");
});

test("#2470 decide() carries the orders, keeps them through a drain, and an OMITTED `claimStalls` changes nothing", () => {
  const { orders } = tickWith({ commit: null }, [claim(N_MIN + 200)]);
  const base = decide({ prs: [], readyRows: [] });
  const withStall = decide({ prs: [], readyRows: [], claimStalls: orders as unknown as Stalls });
  assert.equal(withStall.length, base.length + 1);
  assert.ok(withStall.some((o: { cause: string }) => o.cause === "claim-stalled"));
  const drained = decide({ prs: [], readyRows: [], claimStalls: orders as unknown as Stalls, drain: true });
  assert.ok(drained.some((o: { cause: string }) => o.cause === "claim-stalled"), "a drain does not withhold work in flight");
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
  const facts = claimFactsFrom(input, fakeHost.io) as { worktree: string };
  assert.equal(facts.worktree, WT, "`../wt-2407` resolved against the checkout the gate runs from");
  assert.ok("skip" in claimFactsFrom({ ...input, comments: [] }, fakeHost.io));
});

test("#2470 (7a) a CLEAN tree with UNPUSHED commits keeps them across the release: `--keep-worktree` removes nothing", () => {
  const board = releaseBoard();
  const removed: string[] = [];
  const kept = declineRow(2416, "worker-7", { run: board.run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    keepWorktree: true, removeWorktree: ((p: string) => { removed.push(p); return { removed: true }; }) as never,
    recordGone: NOOP_RECORD_GONE });
  assert.equal(kept.declined, true);
  assert.deepEqual(removed, [], "the recorded worktree is not removed, so the commits that live only there survive");
  assert.equal(board.calls.some((a) => a.includes("worktree") && a.includes("remove")), false, "and no `git worktree remove` ran at all");
  assert.deepEqual(board.edits()[0].added, ["ready"], "the row goes back to the pool (it was ready before the claim)");
  assert.ok(board.edits()[0].removed.includes("session:worker-7"), "and the holder's labels come off, which is what makes it a release");
  assert.ok(board.comments().some((body) => body.includes("released by")), "and the release is RECORDED, so `check` stops naming the tree");

  // THE CONTROL: the same release without the flag calls the remover -- which, on a clean tree, deletes it.
  const control: string[] = [];
  declineRow(2416, "worker-7", { run: releaseBoard().run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    removeWorktree: ((p: string) => { control.push(p); return { removed: true }; }) as never });
  assert.deepEqual(control, [WT], "without `keepWorktree` the tree IS removed -- the defect this clause is about");
});

test("#3407 releasing a nothing-claim POSTS the release record, so a later claim that wrote nothing cannot inherit the old one's time", () => {
  const release = (comments: string[]) => {
    const board = releaseBoard();
    const got = declineRow(2416, "worker-7", { run: board.run as never, fetchComments: () => comments, moveStatus: NO_STATUS as never, recordGone: NOOP_RECORD_GONE });
    assert.equal(got.declined, true);
    return board.comments().filter((body) => body.includes("released by"));
  };
  assert.equal(release([claimRecordComment({ session: "worker-7", nothing: "the claim named no branch and no worktree" })]).length, 1);
  assert.deepEqual(release([]), [], "CONTROL: a row that recorded nothing at all still has no record to supersede, and none is posted");
});

test("#2470 (7a) a DIRTY tree is neither removed nor refused into a stuck claim", () => {
  const dirty = () => ({ removed: false as const, reason: `${WT} has uncommitted change(s) -- refusing to remove it: ?? new-file.mjs`, files: ["?? new-file.mjs"] });
  const stuck = declineRow(2416, "worker-7", { run: releaseBoard().run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    removeWorktree: dirty as never });
  assert.equal(stuck.declined, false, "CONTROL: without the flag a dirty tree refuses the whole decline, so the claim can never be released");
  const board = releaseBoard();
  const freed = declineRow(2416, "worker-7", { run: board.run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    keepWorktree: true, removeWorktree: dirty as never, recordGone: NOOP_RECORD_GONE });
  assert.equal(freed.declined, true, "with it the release goes through and the labels come off");
  assert.ok(board.edits().length === 1);
});

test("#2470 (7b) the respawn's claim ADOPTS the kept tree: nothing is created, nothing is removed, and it is re-stamped to the new instance", () => {
  const order: string[] = [];
  const stamped: [string, string][] = [];
  const claims: { worktree?: string; branch?: string; adoptedBranch?: string }[] = [];
  const adopt = (over: { owner?: string | null; head?: string; exists?: boolean; claimed?: boolean } = {}) => claimWithWorktree(2416, "worker-2416", {
    branch: BRANCH, worktree: WT, adopt: "worker-7",
    run: ((cmd: string, args: string[]) => { order.push(`${cmd} ${args.join(" ")}`); return args.includes("symbolic-ref") ? `${over.head ?? BRANCH}\n` : ""; }) as never,
    exists: () => over.exists ?? true, owner: () => (over.owner === undefined ? "worker-7" : over.owner),
    stamp: (w: string, sess: string) => { stamped.push([w, sess]); },
    claim: ((_n: number, _s: string, deps: { worktree?: string; branch?: string; adoptedBranch?: string }) => { claims.push(deps); return over.claimed === false ? { claimed: false, reason: "B2 refused" } : { claimed: true, statusMoved: true }; }) as never });
  const won = adopt();
  assert.equal(won.claimed, true);
  assert.deepEqual(stamped, [[WT, "worker-2416"]], "the tree becomes the new instance's");
  assert.deepEqual(claims.map(({ branch, worktree }) => ({ branch, worktree })), [{ branch: BRANCH, worktree: WT }],
    "the claim RECORDS the existing branch and worktree");
  assert.equal(order.some((c) => /fetch|worktree add|worktree remove/.test(c)), false, "it creates nothing and removes nothing");
  assert.deepEqual(claims.map((c) => c.adoptedBranch), [BRANCH], "#2769: the adopted branch reaches the claim, so B4 can tell its own PR");

  // A claim that LOSES leaves the tree exactly where it was, re-stamped to its previous owner: it holds another instance's work.
  order.length = 0; stamped.length = 0;
  const lost = adopt({ claimed: false });
  assert.equal(lost.claimed, false);
  assert.match((lost as { reason: string }).reason, /left in place, with its work, and re-stamped `worker-7`/);
  assert.deepEqual(stamped, [[WT, "worker-2416"], [WT, "worker-7"]]);
  assert.equal(order.some((c) => /worktree remove|branch -D/.test(c)), false, "unlike a tree the claim just made, this one is never torn down on a lost race");
});

test("#2470 (7b) a worktree stamped by a DIFFERENT session -- or by nobody, or on another branch -- is STILL REFUSED (the #1432 guard stays)", () => {
  const reason = (over: { owner?: string | null; exists?: boolean; head?: string | null }) => worktreeTargetReason(
    { branch: BRANCH, worktree: WT, issueNumber: 2416, adopt: "worker-7" },
    { exists: () => over.exists ?? true, owner: () => (over.owner === undefined ? "worker-7" : over.owner),
      run: (() => { if (over.head === null) throw new Error("detached"); return `${over.head ?? BRANCH}\n`; }) as never });
  assert.equal(reason({}), null, "CONTROL: the previous holder's own tree, on its branch, is adopted");
  assert.match(String(reason({ owner: "worker-9" })), /stamped by `worker-9`, not `worker-7`/);
  assert.match(String(reason({ owner: null })), /UNSTAMPED/);
  assert.match(String(reason({ head: "agent/other-1" })), /not --branch=agent\/one-instance-one-row-2407/);
  assert.match(String(reason({ head: null })), /no branch \(detached\)/);
  assert.match(String(reason({ exists: false })), /does not exist -- there is nothing to adopt/);
  // ...and the ordinary claim over a tree it finds is refused exactly as before: `adopt` is the ONLY way in.
  const plain = worktreeTargetReason({ branch: BRANCH, worktree: WT, issueNumber: 2416 },
    { exists: () => true, owner: () => "worker-7", run: (() => "") as never });
  assert.match(String(plain), /ALREADY EXISTS, stamped by `worker-7`/);
});

test("#2470 (7b) `--adopt` is refused without both --branch and --worktree, and is not a way to name one only", () => {
  assert.match(String(worktreeFlagsReason({ adopt: "worker-7" })), /--adopt needs --branch and --worktree/);
  assert.match(String(worktreeFlagsReason({ adopt: "worker-7", branch: BRANCH })), /--adopt needs --branch and --worktree/);
  assert.equal(worktreeFlagsReason({ adopt: "worker-7", branch: BRANCH, worktree: WT }), null);
  assert.equal(worktreeFlagsReason({}), null, "and a claim naming neither is unchanged");
});

test("#2748 `implicitAdoptSession` -- the ruling: fires ONLY for the claimant's own tree AND a CONFIRMED-gone predecessor", () => {
  const rule = (over: { exists?: boolean; owner?: string | null; gone?: boolean | null } = {}) => implicitAdoptSession({
    worktree: WT, mySession: "worker-2623",
    exists: () => over.exists ?? true,
    owner: () => (over.owner === undefined ? "worker-2623" : over.owner),
    predecessorGone: () => (over.gone === undefined ? true : over.gone),
  });
  assert.equal(rule(), "worker-2623", "CONTROL: the claimant's own stamped tree, predecessor confirmed gone -- implicit adopt fires");
  assert.equal(rule({ exists: false }), undefined, "no tree, nothing to adopt");
  assert.equal(rule({ owner: "worker-9" }), undefined, "a DIFFERENT session's tree is never auto-adopted -- #1432 stays");
  assert.equal(rule({ owner: null }), undefined, "an UNSTAMPED tree is never auto-adopted either");
  assert.equal(rule({ gone: false }), undefined, "predecessor confirmed STILL ALIVE -- refuses (a genuine collision, not a stale stamp)");
  assert.equal(rule({ gone: null }), undefined,
    "Done-when 2: liveness CANNOT be confirmed (herdr read unavailable / #2747 not yet wired in) -- the refusal stays");
});

test("#2748 `predecessorLivenessUnknown` -- the pure stub answers \"cannot tell\", for tests and any caller with no ledger to read", () => {
  assert.equal(predecessorLivenessUnknown(), null);
  assert.equal(implicitAdoptSession({ worktree: WT, mySession: "worker-2623", exists: () => true, owner: () => "worker-2623",
    predecessorGone: predecessorLivenessUnknown }), undefined, "a caller that never learns anything never fires the implicit adopt");
});

test("#2748 `predecessorGoneReading`/`recordPredecessorGone`: what actually makes production reachable, not #2747 -- reviewer-2754's blocker", () => {
  const dir = mkdtempSync(join(tmpdir(), "a11y-2748-"));
  const ledgerPath = join(dir, "wake-ledger");
  try {
    assert.equal(predecessorGoneReading("worker-2623", { ledgerPath }), null,
      "CONTROL: nothing recorded yet -- cannot tell, same answer as the pure stub");
    recordPredecessorGone("worker-2623", { ledgerPath });
    assert.equal(predecessorGoneReading("worker-2623", { ledgerPath }), true,
      "a decline that recorded it IS the confirmation -- now the ordinary claim can find it");
    assert.equal(predecessorGoneReading("worker-9", { ledgerPath }), null,
      "a DIFFERENT session's record answers nothing for this one -- still cannot tell");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
