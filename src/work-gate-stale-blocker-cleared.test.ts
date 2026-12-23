// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host's rows are the fake's (a world held in memory), and every `git`, clock, closing time and pull request list here is injected; nothing imported reaches `gh`
/**
 * `decide` reads the wall clock for blocker-cleared, so the test pins the clock, or it passes at some hours and not others.
 */
import { rs } from "@rstest/core";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { blockerClearedOrders } from "./work-gate.ts";
import { blockerClearedReading, decide } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { claimStallTick } from "./work-gate/claim-stall-tick.ts";
import { readRecentlyClosed, BLOCKER_CLEARED_DROP_REASONS } from "./work-gate/causes/rows-blocker-cleared.ts";
import { claimRecordComment } from "./row-claim.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";

afterEach(() => forgetActivation());

const oct4At = (hms: string, day = "2026-10-04") => Date.parse(`${day}T${hms}Z`);
const CLEARED = oct4At("10:35:57");
const TODAY = "2026-10-04";
const ROW = 3390;
const SESSION = "worker-3390";
const BRANCH = "agent/a-needs-chairman-row-3390";
const WORKER = "a11ign-ai-workers";
const KEY = "worker-3390/blocker-cleared/row-3390/3384";

type Comment = { body: string; createdAt: string; author: { login: string } };
type Pr = { number: number; headRefName: string; title?: string; createdAt?: string; mergedAt?: string; labels?: { name: string }[]; repoKey?: string };
type Facts = Parameters<typeof blockerClearedReading>[1] extends infer R ? (R extends { claimFacts?: infer F } ? F : never) : never;

const heldRow = () => ({ number: ROW, title: "a row", body: "", labels: [{ name: "in-progress" }, { name: `session:${SESSION}` }],
  blockedBy: { nodes: [{ number: 3384, state: "CLOSED" }] } });
const claimAt = (at: number): Comment => ({ body: claimRecordComment({ session: SESSION, branch: BRANCH, worktree: "../wt-3390" }),
  createdAt: new Date(at).toISOString(), author: { login: WORKER } });
const said = (at: number): Comment => ({ body: "built the first half", createdAt: new Date(at).toISOString(), author: { login: WORKER } });
const elsewherePr = (extra: Partial<Pr> = {}): Pr => ({ number: 134, headRefName: "agent/chairman-answered-3390", title: "Answer the chairman (a11ign/a11ign#3390)",
  createdAt: "2026-10-04T11:06:00Z", repoKey: "agent-org", ...extra });

/** A git that knows no commit and no branch of anyone's: the holder has committed and pushed nothing, unless a test says otherwise. */
const io = { git: () => ({ status: 1, out: "" }), exists: () => false, mtime: () => null };

interface Scenario {
  claimed?: number; comments?: Comment[]; openElsewhere?: Pr[] | null; mergedElsewhere?: Pr[] | null; closings?: Map<number, number> | null;
  /** `false`: do not pass the facts at all (today's caller). */
  facts?: boolean;
  /** The clock `blockerClearedReading` is asked at. */
  now?: number;
}

function assertOrderKeptWithLog(name: string, reading: ReturnType<typeof read>, line: RegExp) {
  assert.ok(only(reading.orders).causeKey.startsWith(KEY), `${name}: the order is kept`);
  assert.deepEqual(reading.drops, [], `${name}: nothing dropped`);
  assert.match(only(reading.log), line, name);
}

/**
 * The real claim-stall tick over one claimed row, handing its facts on, then `blockerClearedReading` over them.
 * @param given the scenario, every part optional
 * @param given.claimed when the holder claimed the row
 * @param given.comments the row's comments, or one claim at `claimed` when unset
 * @param given.openElsewhere the holder's open pull requests in the other tracked repository, or `null` when unreadable
 * @param given.mergedElsewhere the holder's merged pull requests in that repository, or `null` when unreadable
 * @param given.closings the closing times of the blockers, or `null` when they were not read
 * @param given.facts whether the claim facts are passed at all
 * @param given.now the clock the reading is asked at
 */
function read({ claimed = oct4At("10:30:00"), comments, openElsewhere = [], mergedElsewhere = [], closings = new Map([[3384, CLEARED]]), facts = true, now = oct4At("12:00:00") }: Scenario = {}) {
  let claimFacts: Facts = undefined as never;
  const log: string[] = [];
  claimStallTick({ rows: [heldRow()], claimedComments: [{ number: ROW, comments: comments ?? [claimAt(claimed)] }], openPrs: [], mergedPrs: [],
    elsewhere: { open: openElsewhere, merged: mergedElsewhere } as never, io, repo: "/home/agent/repos/a11y-witness", now: oct4At("12:00:00"), restartAt: null, agents: null,
    stateDir: "/state", ledger: () => "", log: (line: string) => log.push(line), read: () => ({}), write: () => {},
    onFacts: (f: unknown) => { claimFacts = f as Facts; } });
  return blockerClearedReading([heldRow()], { today: TODAY, nowMs: now, openPrs: [], closings, ...(facts ? { claimFacts } : {}) });
}

const only = <T,>(items: T[]): T => {
  assert.equal(items.length, 1, JSON.stringify(items));
  return items[0];
};

test("#3451 (5) THE POSITIVE CONTROL: claimed BEFORE the clearing, nothing done since, no pull request anywhere -- ONE order, today's prompt, no drop", () => {
  const reading = read();
  const order = only(reading.orders);
  assert.equal(order.causeKey, KEY);
  assert.deepEqual(reading.drops, []);
  assert.deepEqual(reading.log, []);
  assert.deepEqual(reading.orders, blockerClearedOrders([heldRow()], { today: TODAY, nowMs: oct4At("12:00:00"), closings: new Map([[3384, CLEARED]]) }),
    "the order is byte-for-byte what a caller without the facts gets");
  assert.match(order.prompt, /PICK IT BACK UP; you already hold the claim/);
});

test("#3451 (1) the #3390 timeline: blocker closed 10:35:57Z, claim 10:37:38Z -- no order, one drop, `claimed-after-clearing`", () => {
  const claimed = oct4At("10:37:38");
  const reading = read({ claimed });
  assert.deepEqual(reading.orders, []);
  assert.deepEqual(reading.drops, [{ causeKey: KEY, reason: "claimed-after-clearing", at: claimed }]);
  assert.match(only(reading.log), /^SHELVED row #3390: blocker-cleared order dropped, claimed-after-clearing \(claimed 2026-10-04T10:37:38.000Z, blockers closed 2026-10-04T10:35:57.000Z/);
  assert.equal(only(read({ claimed, facts: false }).orders).causeKey, KEY, "today's `blockerClearedOrders` emits it");
});

test("#3451 (2) claimed before the clearing, but the holder's pull request is OPEN in another tracked repository (a `Closes: none` one) -- `own-pull-request`", () => {
  const reading = read({ openElsewhere: [elsewherePr()] });
  assert.deepEqual(reading.orders, []);
  assert.deepEqual(reading.drops, [{ causeKey: KEY, reason: "own-pull-request", at: oct4At("11:06:00") }]);
});

test("#3451 (3) the same pull request MERGED after the claim -- `own-pull-request`, decided at the merge", () => {
  const reading = read({ mergedElsewhere: [elsewherePr({ mergedAt: "2026-10-04T11:19:39Z" })] });
  assert.deepEqual(reading.drops, [{ causeKey: KEY, reason: "own-pull-request", at: oct4At("11:19:39") }]);
  assert.deepEqual(reading.orders, []);
  assert.equal(only(read({ mergedElsewhere: [elsewherePr({ mergedAt: "2026-10-04T10:00:00Z" })] }).orders).causeKey, KEY,
    "CONTROL: a merge BEFORE the claim is another instance's work, and the holder is still told");
});

test("#3451 (4) no pull request, but the holder commented at 10:50:00Z -- `moved-since-clearing`; a comment BEFORE the clearing is not a move", () => {
  const reading = read({ comments: [claimAt(oct4At("10:30:00")), said(oct4At("10:50:00"))] });
  assert.deepEqual(reading.drops, [{ causeKey: KEY, reason: "moved-since-clearing", at: oct4At("10:50:00") }]);
  assert.deepEqual(reading.orders, []);
  assert.equal(only(read({ comments: [claimAt(oct4At("10:30:00")), said(oct4At("10:33:00"))] }).orders).causeKey, KEY, "CONTROL: moved, but before the clearing");
});

test("#3451 a pull request that is HELD is a declared wait and does not answer the cause (#2493): its owner must still hear the last edge close", () => {
  const held = elsewherePr({ labels: [{ name: "hold:ceo" }] });
  assert.equal(only(read({ openElsewhere: [held] }).orders).causeKey, KEY);
  assert.equal(read({ openElsewhere: [elsewherePr({ labels: [{ name: "lane:any" }] })] }).orders.length, 0, "CONTROL: the same PR without the hold drops it");
});

test("#3451 (8) a pull request in another repository that is NOT the holder's (another row's) drops nothing", () => {
  const theirs = elsewherePr({ number: 200, headRefName: "agent/something-else-3999", title: "Something else (a11ign/a11ign#3999)" });
  const reading = read({ openElsewhere: [theirs], mergedElsewhere: [{ ...theirs, mergedAt: "2026-10-04T11:19:39Z" }] });
  assert.equal(only(reading.orders).causeKey, KEY);
  assert.deepEqual(reading.drops, []);
});

test("#3451 (6) EACH REFUSED READ FAILS TOWARD TELLING THE HOLDER: the order is kept and the log names the read", () => {
  const claimedAfter = oct4At("10:37:38");
  const unreadableRecord = read({ comments: [] });
  const noElsewhere = read({ claimed: claimedAfter, openElsewhere: null, mergedElsewhere: null });
  const noClosings = read({ claimed: claimedAfter, closings: null });
  const onTheGrid = 20_000 * 72 * 60 * 60_000 + 60_000;
  const unknownBlocker = read({ claimed: claimedAfter, closings: new Map([[999, CLEARED]]), now: onTheGrid });
  const cases: [string, ReturnType<typeof read>, RegExp][] = [
    ["claim record", unreadableRecord, /order KEPT -- the claim read was refused \(.*no claim record/],
    ["elsewhere", noElsewhere, /order KEPT -- the claim read was refused \(.*other tracked repository's open pull requests could not be read/],
    ["closings", noClosings, /order KEPT -- the closing times were not read/],
    ["a blocker absent from closings", unknownBlocker, /order KEPT -- the closing time of #3384 was not read/],
  ];
  for (const [name, reading, line] of cases) assertOrderKeptWithLog(name, reading, line);
  const noTick = blockerClearedReading([heldRow()], { today: TODAY, nowMs: oct4At("12:00:00"), closings: new Map([[3384, CLEARED]]), claimFacts: null });
  assert.equal(only(noTick.orders).causeKey, KEY, "a tick that read no claim keeps the order");
  assert.match(only(noTick.log), /the claim-stall tick read no claim/);
  assert.equal(read({ claimed: claimedAfter }).orders.length, 0, "CONTROL: with every read made, the first three DO drop");
});

test("#3451 (7) a drop's reason is one of THREE, and the three cases above each produce a different one", () => {
  assert.deepEqual([...BLOCKER_CLEARED_DROP_REASONS], ["claimed-after-clearing", "own-pull-request", "moved-since-clearing"]);
  const drops = [read({ claimed: oct4At("10:37:38") }), read({ openElsewhere: [elsewherePr()] }), read({ comments: [claimAt(oct4At("10:30:00")), said(oct4At("10:50:00"))] })]
    .flatMap((reading) => reading.drops);
  assert.equal(drops.length, 3, "the population is not empty: this is the control the closed-set assertion is read against");
  assert.deepEqual(drops.map((d) => d.reason).sort(), [...BLOCKER_CLEARED_DROP_REASONS].sort());
});

function claimFactsOfClaimedAfterClearing(): Facts {
  let claimFacts: Facts = undefined as never;
  claimStallTick({ rows: [heldRow()], claimedComments: [{ number: ROW, comments: [claimAt(oct4At("10:37:38"))] }], openPrs: [], mergedPrs: [], elsewhere: { open: [], merged: [] } as never,
    io, repo: "/home/agent/repos/a11y-witness", now: oct4At("12:00:00"), restartAt: null, agents: null, stateDir: "/state", ledger: () => "", log: () => {},
    read: () => ({}), write: () => {}, onFacts: (f: unknown) => { claimFacts = f as Facts; } });
  return claimFacts;
}

function withFakeDateAt(now: number, body: () => void) {
  const restore = useFakeDateAt(now);
  try {
    body();
  } finally {
    restore();
  }
}

function useFakeDateAt(now: number) {
  rs.useFakeTimers({ toFake: ["Date"], now });
  return () => rs.useRealTimers();
}

test("#3451 `decide` carries it: the order is absent with the facts and present without them, and no caller that omits `claimFacts` changes", () => {
  const args = { prs: [], readyRows: [], openRows: [heldRow()], closings: new Map([[3384, CLEARED]]) };
  const claimFacts = claimFactsOfClaimedAfterClearing();
  const blockerCleared = (orders: { cause: string }[]) => orders.filter((o) => o.cause === "blocker-cleared");
  withFakeDateAt(oct4At("12:00:00"), () => {
    assert.equal(blockerCleared(decide(args as never)).length, 1, "without `claimFacts` (an old caller) the order is emitted, as before");
    assert.equal(blockerCleared(decide({ ...args, claimFacts } as never)).length, 0);
  });
});

const oct5At = (iso: string) => oct4At(iso, "2026-10-05");
const BOUND = oct5At("02:02:42");
const NUMBER = 3534;
const HOLDER = "worker-3534";

/** A listing as the read returns it, trimmed: sorted by `updatedAt` descending, with 3538's closing OLDER than anything's `updatedAt`. */
const listing = [
  { number: 3723, closedAt: "2026-10-05T22:56:16Z", updatedAt: "2026-10-05T22:56:16Z" },
  { number: 3667, closedAt: "2026-10-05T12:11:59Z", updatedAt: "2026-10-05T12:11:59Z" },
  { number: 3538, closedAt: "2026-10-04T20:31:42Z", updatedAt: "2026-10-05T03:00:00Z" },
  { number: 3532, closedAt: "2026-10-05T00:38:59Z", updatedAt: "2026-10-05T02:02:42Z" },
];
const closingsOf = (rows: object[] = listing) => recentlyClosedOver(rows).closings;
/**
 * The recently-closed read over the fake code host. `reads` counts the reads made of it.
 * @param rows the nodes the connection answers with, `null` for an answer that carries none, or an `Error` for a refused read
 */
function recentlyClosedOver(rows: readonly object[] | null | Error) {
  const host = createFakeCodeHost();
  host.rowsWorld.gate.recentlyClosed = rows;
  let reads = 0;
  const read = host.rows!.recentlyClosedRowsOf;
  host.rows!.recentlyClosedRowsOf = (request) => { reads += 1; return read(request); };
  substituteCodeHost(host);
  return { closings: readRecentlyClosed(), reads: () => reads };
}

const rowOf = (blockers: number[]) => ({ number: NUMBER, title: "a row", body: "", labels: [{ name: "in-progress" }, { name: `session:${HOLDER}` }],
  blockedBy: { nodes: blockers.map((number) => ({ number, state: "CLOSED" })) } });

function assertBoundedOrderKept({ name, closings, now, line, claimed }: { name: string; closings: ReturnType<typeof closingsOf>; now: number; line: RegExp; claimed: number }) {
  const reading = readBounded({ ...T3534, now, claimed, closings });
  assert.equal(reading.orders.length, 1, `${name}: the order is kept`);
  assert.deepEqual(reading.drops, [], `${name}: nothing dropped`);
  assert.match(only(reading.log), line, name);
}

/**
 * The real claim-stall tick over the #3534 row, then `blockerClearedReading` over its facts, at `now`.
 * @param given the row's blockers, its claim and the closings the reading uses
 * @param given.blockers the numbers of the row's blockers
 * @param given.claimed when the holder claimed the row
 * @param given.closings the closing times the reading uses, from `closingsOf`
 * @param given.now the clock the reading is asked at
 */
function readBounded({ blockers, claimed, closings, now }: { blockers: number[]; claimed: number; closings: ReturnType<typeof closingsOf>; now: number }) {
  let claimFacts: Facts = undefined as never;
  const comment = { body: claimRecordComment({ session: HOLDER, branch: "agent/a-blocker-3534", worktree: "../wt-3534" }), createdAt: new Date(claimed).toISOString(), author: { login: WORKER } };
  claimStallTick({ rows: [rowOf(blockers)], claimedComments: [{ number: NUMBER, comments: [comment] }], openPrs: [], mergedPrs: [], elsewhere: { open: [], merged: [] } as never, io,
    repo: "/home/agent/repos/a11y-witness", now, restartAt: null, agents: null, stateDir: "/state", ledger: () => "", log: () => {}, read: () => ({}), write: () => {},
    onFacts: (f: unknown) => { claimFacts = f as Facts; } });
  return blockerClearedReading([rowOf(blockers)], { today: "2026-10-05", nowMs: now, openPrs: [], closings, claimFacts });
}

const T3534 = { blockers: [3509, 3532, 3667], now: oct5At("18:38:49") };

test("#3706 (a) the reader asks ONE read, and bounds an absent row by the OLDEST LISTED updatedAt (not the oldest closing)", () => {
  const { closings, reads } = recentlyClosedOver(listing);
  assert.equal(reads(), 1);
  assert.equal(closings?.closedNoLaterThan, BOUND);
  assert.ok(Math.min(...(closings as Map<number, number>).values()) < BOUND, "CONTROL: the oldest listed closing is NOT the bound, so the two sorts are told apart");
  assert.equal(closings?.get(3667), oct5At("12:11:59"), "the map is still a Map of closings");
});

test("#3706 (b) THE BOUND IS CHECKED, NOT TRUSTED: a listing not sorted by updatedAt, or one with an unreadable updatedAt, carries none", () => {
  const sortedByCreation = [...listing].reverse();
  const noUpdated = listing.map(({ updatedAt: _dropped, ...rest }) => rest);
  const garbled = listing.map((r, i) => (i === 2 ? { ...r, updatedAt: "not a date" } : r));
  for (const [name, rows] of [["unsorted", sortedByCreation], ["no updatedAt", noUpdated], ["unreadable updatedAt", garbled], ["empty", []]] as const) {
    assert.equal(closingsOf([...rows])?.closedNoLaterThan, undefined, name);
  }
  assert.equal(closingsOf()?.closedNoLaterThan, BOUND, "CONTROL: the sorted listing does carry one");
  assert.equal(recentlyClosedOver(new Error("gh refused")).closings, null);
  assert.equal(recentlyClosedOver(null).closings, null, "#5050: an answer that is no connection is a refusal, never an empty list");
});

test("#3706 (1) the #3534 timeline: #3509 absent, claim 2026-10-05T18:37:10Z -- no order, one drop, `claimed-after-clearing` (and it was KEPT before)", () => {
  const reading = readBounded({ ...T3534, claimed: oct5At("18:37:10"), closings: closingsOf() });
  assert.deepEqual(reading.orders, []);
  assert.deepEqual(reading.drops.map((d) => d.reason), ["claimed-after-clearing"]);
  assert.match(only(reading.log), /^SHELVED row .*3534.*blocker-cleared order dropped, claimed-after-clearing \(claimed 2026-10-05T18:37:10.000Z, blockers closed 2026-10-05T12:11:59.000Z/);
});

test("#3706 (1b) CONTROL for (1): the same row claimed BEFORE the newest listed closing (#3667, 12:11:59Z) gets ONE order", () => {
  const reading = readBounded({ ...T3534, claimed: oct5At("10:00:00"), closings: closingsOf() });
  assert.equal(only(reading.orders).causeKey.startsWith(`${HOLDER}/blocker-cleared/row-3534/3509.3532.3667`), true);
  assert.deepEqual(reading.drops, []);
});

const BOUNDED = { blockers: [3509, 3532], now: oct5At("02:20:00") };

test("#3706 (2) the same row claimed BEFORE the bound: ONE order, and the log line names the bound used", () => {
  const reading = readBounded({ ...BOUNDED, claimed: oct5At("01:00:00"), closings: closingsOf() });
  only(reading.orders);
  assert.deepEqual(reading.drops, []);
  assert.match(only(reading.log), /order KEPT -- #3509 is absent from the closing list and closed no later than 2026-10-05T02:02:42.000Z, the oldest listed updatedAt, and the claim \(2026-10-05T01:00:00.000Z\) is not after it/);
});

test("#3706 (2b) CONTROL for (2): claimed AFTER the bound, the bound is what drops it, and the line names it", () => {
  const reading = readBounded({ ...BOUNDED, claimed: oct5At("02:10:00"), closings: closingsOf() });
  assert.deepEqual(reading.orders, []);
  assert.match(only(reading.log), /SHELVED .*claimed-after-clearing \(claimed 2026-10-05T02:10:00.000Z, #3509 is absent from the closing list and closed no later than 2026-10-05T02:02:42.000Z/);
});

test("#3706 (3) THE POSITIVE CONTROL: an absent blocker, claim after the oldest listed CLOSING and before the oldest listed updatedAt -- ONE order, because the bound cannot prove it", () => {
  const claimed = oct5At("01:30:00");
  const oldestListedClosing = Math.min(...(closingsOf() as Map<number, number>).values());
  assert.ok(oldestListedClosing < claimed && claimed < BOUND, "the fixture sits between the two bounds");
  const reading = readBounded({ ...BOUNDED, claimed, closings: closingsOf() });
  only(reading.orders);
  assert.deepEqual(reading.drops, []);
});

test("#3706 (4) an EMPTY listing, a refused read and a list that bounds nothing each KEEP the order and say which read was missing", () => {
  const claimed = oct5At("18:37:10");
  const onTheGrid = 20_000 * 72 * 60 * 60_000 + 60_000;
  const cases: [string, ReturnType<typeof closingsOf>, number, RegExp][] = [
    ["null", null, T3534.now, /order KEPT -- the closing times were not read/],
    ["empty", closingsOf([]), onTheGrid, /order KEPT -- the closing list was empty, so no bound exists/],
    ["a map with no bound", new Map([[3532, oct5At("00:38:59")], [3667, oct5At("12:11:59")]]), T3534.now, /order KEPT -- the closing time of #3509 was not read/],
    ["a listing not sorted by updatedAt", closingsOf([...listing].reverse()), T3534.now, /order KEPT -- the closing time of #3509 was not read/],
  ];
  for (const [name, closings, now, line] of cases) assertBoundedOrderKept({ name, closings, now, line, claimed });
  assert.equal(readBounded({ ...T3534, claimed, closings: closingsOf() }).drops.length, 1, "CONTROL: with the sorted listing the same row drops");
});

const POP_CLAIM = oct4At("10:30:00");
const POP_SESSION = "worker-805";
const POP_ROW = 805;
const POP_OTHER_ROW = 806;
const POP_OTHER_TRACKER = { key: "agent-org", repo: "a11ign/agent-org" };
/** The agents listing: the holder is idle at its prompt with the standing panes present, since a listing without them reads `unknown`, which is no stall. */
const POP_AGENTS = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }, { label: POP_SESSION, status: "idle" }];
type Placement = "home" | "elsewhere" | "other-tracker";

const popRow = (number: number) => ({ number, title: `row ${number}`, body: "", labels: [{ name: "in-progress" }, { name: `session:${POP_SESSION}` }],
  blockedBy: { nodes: [{ number: 3384, state: "CLOSED" }] } });
const popClaim = (number: number) => ({ number, comments: [{ body: claimRecordComment({ session: POP_SESSION, branch: `agent/x-${number}`, worktree: `../wt-${number}` }),
  createdAt: new Date(POP_CLAIM).toISOString(), author: { login: WORKER } }] });
/**
 * A pull request of the holder's, on the claim's branch, opened 15 minutes after the claim (young, and inside the clock's own interval).
 * @param number the row the pull request is for
 * @param extra the fields that replace the defaults
 */
const popPr = (number: number, extra: Partial<Pr> = {}): Pr => ({ number: 900 + number, headRefName: `agent/x-${number}`, title: `row ${number}`,
  createdAt: "2026-10-04T10:45:00Z", ...extra });
/** A failing check on the holder's own pull request: the one case the nudge ruling exempts, the red-check nudge (`redCheckNudgePrompt`). */
const POP_RED = [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }];

function assertTypedWithoutPullRequest(placement: Placement) {
  const typed = populationOf(placement, { withPr: false });
  assert.ok(typed.some((o) => o.cause === "claim-stalled"), `${placement}: claim-stalled is typed without the pull request`);
  assert.ok(typed.some((o) => o.cause === "blocker-cleared"), `${placement}: blocker-cleared is typed without the pull request`);
}

/**
 * Every order typed for the placement, as `{ cause, causeKey }`, over the claim's life. The nudge memory is carried between ticks as the state file carries it: an idle run is counted from its first tick, so a memory dropped each tick never stalls.
 * @param placement where the holder's pull request is, or the other tracker's row and its pull request
 * @param given the pull request's state for the placement
 * @param given.withPr whether the holder has an open pull request for the row
 * @param given.red whether a failing check sits on that pull request
 */
function populationOf(placement: Placement, { withPr, red = false }: { withPr: boolean; red?: boolean }): { cause: string; causeKey: string; }[] {
  const otherRow = placement === "other-tracker";
  const row = otherRow ? POP_OTHER_ROW : POP_ROW;
  const prExtra = red ? { statusCheckRollup: POP_RED } as Partial<Pr> : {};
  const homeOpen = withPr && placement === "home" ? [popPr(row, prExtra)] : [];
  const elsewhereOpen = withPr && placement !== "home" ? [popPr(row, otherRow ? { ...prExtra, repoKey: "agent-org", repo: "a11ign/agent-org", body: `Closes a11ign/agent-org#${row}` } as Partial<Pr> : { ...prExtra, repoKey: "agent-org" })] : [];
  const memory: Record<string, unknown> = {};
  const typed: { cause: string; causeKey: string; }[] = [];
  let claimFacts: Facts = undefined as never;
  for (let minutes = 0; minutes <= 240; minutes += 5) {
    const tick = claimStallTick({ rows: otherRow ? [] : [popRow(row)], claimedComments: otherRow ? [] : [popClaim(row)], openPrs: homeOpen, mergedPrs: [],
      elsewhere: { open: elsewhereOpen, merged: [] } as never, trackers: otherRow ? [{ ...POP_OTHER_TRACKER, rows: [popRow(row)], claimedComments: [popClaim(row)] }] : [],
      io, repo: "/home/agent/repos/a11y-witness", now: POP_CLAIM + minutes * 60_000, restartAt: null, agents: POP_AGENTS,
      agentSessions: null, stateDir: "/state", ledger: () => "", log: () => {}, read: () => JSON.parse(JSON.stringify(memory)),
      write: (_path: string, state: object) => { for (const k of Object.keys(memory)) delete memory[k]; Object.assign(memory, state); },
      onFacts: (f: unknown) => { if (minutes === 0) claimFacts = f as Facts; } } as never) as unknown as { cause: string; causeKey: string; }[];
    typed.push(...tick.map((o) => ({ cause: o.cause, causeKey: o.causeKey })));
  }
  const reading = otherRow
    ? blockerClearedReading([{ ...popRow(row), repoKey: "agent-org", repo: "a11ign/agent-org" }], { today: TODAY, nowMs: oct4At("12:00:00"), openPrs: elsewhereOpen, closings: new Map([[3384, CLEARED]]) })
    : blockerClearedReading([popRow(row)], { today: TODAY, nowMs: oct4At("12:00:00"), openPrs: homeOpen, closings: new Map([[3384, CLEARED]]), claimFacts });
  typed.push(...reading.orders.map((o) => ({ cause: "blocker-cleared", causeKey: o.causeKey })));
  return typed;
}

test("agent-org#805 THE POPULATION: no claim-stalled or blocker-cleared order is typed for a held row with an open closing pull request, in either tracker", () => {
  for (const placement of ["home", "elsewhere", "other-tracker"] as const) {
    assert.deepEqual(populationOf(placement, { withPr: true }), [], `${placement}: an open closing pull request types nothing`);
  }
});

test("agent-org#805 RED-CHECK CONTROL: the holder's OWN RED pull request IS nudged (the red-check nudge, the one exception), and nothing else is typed for it", () => {
  const typed = populationOf("home", { withPr: true, red: true });
  assert.ok(typed.some((o) => o.cause === "claim-stalled"), "a red own pull request is typed: the red-check nudge is the exception the ruling names");
  assert.deepEqual([...new Set(typed.map((o) => o.cause))], ["claim-stalled"], "blocker-cleared is still not typed for it");
});

test("agent-org#805 POSITIVE CONTROL: the same rows with NO pull request ARE typed -- claim-stalled once idle, and blocker-cleared for the home row", () => {
  for (const placement of ["home", "elsewhere", "other-tracker"] as const) assertTypedWithoutPullRequest(placement);
});

const otherRowOf = (number: number) => ({ ...popRow(number), repoKey: "agent-org", repo: "a11ign/agent-org" });
/**
 * A pull request for the other tracker's row. A closing reference is read against the tracker it names: `a11ign/agent-org#806` in any repository, `#806` in the repository the pull request is in.
 * @param body the pull request's body, with its closing reference
 * @param extra the fields that replace the defaults, such as the repository
 */
const otherPrOf = (body: string, extra: Record<string, unknown> = {}) => ({ number: 906, headRefName: "agent/x-806", title: "row 806", createdAt: "2026-10-04T10:45:00Z",
  body, labels: [], statusCheckRollup: [], repoKey: "agent-org", repo: "a11ign/agent-org", ...extra });
const clearedFor = (pr: Record<string, unknown>) => blockerClearedReading([otherRowOf(806)], { today: TODAY, nowMs: oct4At("12:00:00"), openPrs: [pr], closings: new Map([[3384, CLEARED]]) }).orders;

test("agent-org#1162 an other-tracker row whose open pull request closes it is NOT re-offered, however the reference is written", () => {
  assert.equal(clearedFor(otherPrOf("Closes a11ign/agent-org#806")).length, 0, "the tracker-qualified reference resumes the row");
  assert.equal(clearedFor(otherPrOf("Closes #806")).length, 0, "a bare reference in the tracker's own repository is the same row");
  assert.equal(clearedFor(otherPrOf("Closes #806", { repo: "a11ign/a11ign" })).length, 1, "CONTROL: a bare #806 in ANOTHER repository closes that repository's #806, not this row");
  assert.equal(clearedFor(otherPrOf("Closes a11ign/agent-org#807")).length, 1, "POSITIVE CONTROL: a pull request that closes another row resumes nothing");
});
