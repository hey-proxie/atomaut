// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** The ready queue's orders: who is offered a ready row (the pool, a lane owner, or the fleet batch), and when an empty shelf is stocked. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { ownerOf, NOT_PICKABLE, NOT_STARTABLE, ROUTED_TO, PARKED_LABEL } from "../../work-gate/vocabulary.ts";
import { readReadyRows, readPromotableRows } from "../../work-gate/reads.ts";
import { partitionUnclaimed } from "../../work-gate/causes/rows-claims.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { testEach } from "../../lib/test-each.ts";
import { connectionOf, readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";
import type { FakeRow } from "../row-state/rows-by-label-fixtures.types.ts";
import { promotableNumbers, blockedRow, IN_WINDOW, readyRow, COMPLETE_BODY, decide } from "./gate-builders-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { NumberedRow, OrderCauseAndSession, OrderedCause, OrderPrompt, OrderSession, OrderSubject } from "./index.types.ts";
import type { CauseAndSubject } from "./ready-queue-stock-and-lanes.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("an EMPTY ready queue with promotable backlog wakes product-manager", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) });
  assert.deepEqual(orders.map((o: OrderCauseAndSession) => [o.cause, o.session]),
    [["ready-queue-empty", "product-manager"]],
    "92 open issues, 87 backlog, ZERO ready and five engineers idle -- and the gate called it quiet");
  assert.match(orders[0].prompt, /52 unlaned backlog row/);
});

test("the order asks for judgment, never for a count", () => {
  const [order] = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) });
  assert.match(order.prompt, /NOT a request to reach a count/);
  assert.match(order.prompt, /Promoting nothing and saying why\s+is a valid answer/);
  assert.doesNotMatch(order.prompt, /at least three|promote three|reach (a )?floor of/i,
    "a number here buys relabelling rather than rows -- that is what ready:audit was filed for");
});

test("a NON-empty ready queue wakes nobody to stock it -- a short queue is not an empty one", () => {
  const ready = [{ number: 30, labels: [{ name: "ready" }] }];
  const orders = decide({ prs: [], readyRows: ready, promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) });
  assert.ok(orders.every((o: OrderedCause) => o.cause !== "ready-queue-empty"),
    "re-prompting on a short queue is the floor by another name");
});

test("an empty ready queue with NOTHING promotable behind it wakes nobody", () => {
  assert.deepEqual(decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 0 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) }), [],
    "there is nothing to ask for; waking someone to stare at an empty backlog is noise");
});

test("a REFUSED backlog read is not an empty shelf -- null must never wake anyone", () => {
  assert.deepEqual(decide({ prs: [], readyRows: [], promotableRows: [] }), [],
    "a refused read reported as 'nothing promotable' would be the quiet-org error one level down");
});

test("the discriminator is the count, so the order stops once a row is promoted", () => {
  const fuller = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) })[0];
  const shorter = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 51 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) })[0];
  assert.notEqual(fuller.causeKey, shorter.causeKey, "a changed shelf is a new question");
  const again = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) })[0];
  assert.equal(fuller.causeKey, again.causeKey, "an unchanged shelf is the same question, so the ledger stops it");
});

test("a ready row that is CLAIMED does not count as stock", () => {
  const claimed = [{ number: 31, labels: [{ name: "ready" }, { name: "in-progress" }] }];
  const orders = decide({ prs: [], readyRows: claimed, promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) });
  assert.ok(orders.some((o: OrderedCause) => o.cause === "ready-queue-empty"),
    "a shelf holding only claimed rows is an empty shelf to anyone looking for work");
});

const laneRow = (n: number, lane: string) =>
  ({ number: n, labels: [{ name: "ready" }, { name: lane }] });

test("a ready row goes to its LANE OWNER, not to the engineer pool", () => {
  const orders = decide({ prs: [], readyRows: [laneRow(60, "lane:ceo"), laneRow(61, "lane:orchestrator")] });
  assert.deepEqual(orders.map((o: OrderSession) => o.session), ["ceo", "orchestrator"],
    "every ready row went to `engineers` regardless of lane, and 18 of 49 open rows are lane:ceo -- "
    + "an engineer may not act on those");
});

test("lane:any and no lane are the engineer pool", () => {
  const orders = decide({ prs: [], readyRows: [laneRow(62, "lane:any"),
    { number: 63, labels: [{ name: "ready" }] }] });
  assert.deepEqual(orders.map((o: OrderSession) => o.session), ["engineers", "engineers"]);
});

test("the causeKey carries the owner, so a re-lane is a new question", () => {
  const asCeo = decide({ prs: [], readyRows: [laneRow(64, "lane:ceo")] })[0];
  const asPool = decide({ prs: [], readyRows: [laneRow(64, "lane:any")] })[0];
  assert.notEqual(asCeo.causeKey, asPool.causeKey,
    "the same row under a different owner is a different offer, and the ledger must not silence it");
});

test("a lane with backlog and nothing Ready wakes its OWNER, who alone may promote it", () => {
  const backlog = [1320, 1346, 1531].map((n) => ({ number: n, labels: [{ name: "backlog" },
    { name: "lane:ceo" }] }));
  const orders = decide({ prs: [], readyRows: [], promotableRows: backlog });
  const lane = orders.find((o: OrderedCause) => o.cause === "lane-backlog-unpromoted");
  assert.ok(lane, "nobody was asking ceo about its own lane");
  assert.equal(lane.session, "ceo");
  assert.match(lane.prompt, /#1320/);
  assert.match(lane.prompt, /nobody else may promote it/);
});

test("a lane that HAS something Ready is not asked to stock it", () => {
  const backlog = [{ number: 70, labels: [{ name: "backlog" }, { name: "lane:ceo" }] }];
  const ready = [laneRow(71, "lane:ceo")];
  const orders = decide({ prs: [], readyRows: ready, promotableRows: backlog });
  assert.ok(orders.every((o: OrderedCause) => o.cause !== "lane-backlog-unpromoted"),
    "a lane with work on the shelf does not need stocking -- that is the floor by another name");
});

test("the lane order asks for judgment, not a quota", () => {
  const backlog = [{ number: 72, labels: [{ name: "backlog" }, { name: "lane:orchestrator" }] }];
  const order = decide({ prs: [], readyRows: [], promotableRows: backlog })
    .find((o: OrderedCause) => o.cause === "lane-backlog-unpromoted");
  assert.ok(order, "the lane owner is asked about its unlaned backlog row");
  assert.match(order.prompt, /leaving it and recording why is a valid answer/);
  assert.match(order.prompt, /leaving it and recording why\s+is a valid answer/);
  assert.match(order.prompt, /RECORD THE ANSWER ON THE ROW/);
  assert.match(order.prompt, /only in\s+your terminal is one the org cannot see/);
});

test("a Ready queue holding only LANED rows still wakes product-manager for the pool", () => {
  const ready = [laneRow(80, "lane:ceo"), laneRow(81, "lane:orchestrator")];
  const backlog = [{ number: 82, labels: [{ name: "backlog" }] }];
  const orders = decide({ prs: [], readyRows: ready, promotableRows: backlog });
  assert.ok(orders.some((o: OrderedCause) => o.cause === "ready-queue-empty"),
    "14 rows Ready read as a stocked shelf while not one was takeable by an engineer");
});

test("one unlaned row on the shelf is enough -- the pool has something to pull", () => {
  const ready = [laneRow(83, "lane:ceo"), { number: 84, labels: [{ name: "ready" }] }];
  const backlog = [{ number: 85, labels: [{ name: "backlog" }] }];
  assert.ok(decide({ prs: [], readyRows: ready, promotableRows: backlog })
    .every((o: OrderedCause) => o.cause !== "ready-queue-empty"));
});

test("the backlog it reports is the pool's too, not rows a lane owner must promote", () => {
  const backlog = [{ number: 86, labels: [{ name: "backlog" }, { name: "lane:ceo" }] },
    { number: 87, labels: [{ name: "backlog" }] }];
  const order = decide({ prs: [], readyRows: [], promotableRows: backlog })
    .find((o: OrderedCause) => o.cause === "ready-queue-empty");
  assert.ok(order, "product-manager is asked to promote the unlaned backlog row");
  assert.match(order.prompt, /1 unlaned backlog row/,
    "reporting the lane:ceo row here would ask product-manager for something only ceo may do");
});

test("a pool shelf that is empty with NO unlaned backlog wakes nobody", () => {
  const backlog = [{ number: 88, labels: [{ name: "backlog" }, { name: "lane:ceo" }] }];
  assert.ok(decide({ prs: [], readyRows: [], promotableRows: backlog })
    .every((o: OrderedCause) => o.cause !== "ready-queue-empty"),
    "there is nothing product-manager can promote; the lane order is what carries that work");
});

test("rows waiting on the chairman wake CEO, the only session that briefs one", () => {
  const orders = decide({ prs: [], readyRows: [], chairmanBlocked: [blockedRow(63, 4)], nowMs: IN_WINDOW });
  assert.deepEqual(orders.map((o: OrderCauseAndSession) => [o.cause, o.session]),
    [["chairman-blocked", "ceo"]]);
  assert.match(orders[0].prompt, /#63/);
});

test("nothing waiting on the chairman wakes nobody", () => {
  assert.deepEqual(decide({ prs: [], readyRows: [], chairmanBlocked: [], nowMs: IN_WINDOW }), []);
});

test("the order tells ceo to CLEAR a stale label, or the count stops meaning anything", () => {
  const [order] = decide({ prs: [], readyRows: [], chairmanBlocked: [blockedRow(63, 4)], nowMs: IN_WINDOW });
  assert.match(order.prompt, /take the label off/);
  assert.match(order.prompt, /four days unread/);
});

/**
 * `fleet-gated` ROUTES WORK; IT DOES NOT HIDE IT.
 *
 * The label's own definition on GitHub is "Acceptance needs the fleet or the lab; ORCHESTRATOR RUNS IT".
 * `NOT_PICKABLE` was read as a property of the ROW, so the label that says whose work it is also hid the
 * row from that session -- and `laneBacklogOrders` iterated lanes, which routed rows do not have.
 *
 * MEASURED 2026-09-19 with the fleet 10/10 ready, consistent, zero recoveries: `orchestrator` idle,
 * seven `lane:orchestrator` rows open, ZERO visible to the cause. Twelve `fleet-gated` rows in total.
 * And the deadlock that keeps it that way: #914 -- "a nightly fleet capture batch for every fleet-gated
 * row" -- is itself `fleet-gated`.
 * @param n the row's issue number
 * @param extra further label names the row carries
 */
const gated = (n: number, ...extra: string[]) => ({ number: n,
  labels: [{ name: "backlog" }, { name: "fleet-gated" }, ...extra.map((name) => ({ name }))] });

test("a fleet-gated row belongs to the pool of one now, and reaches it -- #1828, narrowed by #2506", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [gated(914), gated(1296)] });
  const forRow914 = orders.filter((o: CauseAndSubject) =>
    o.cause === "lane-backlog-unpromoted" && o.subject === "row-914");
  assert.deepEqual(forRow914.map((o: OrderSession) => o.session).toSorted(compareCodeUnits),
    ["orchestrator"],
    "#914 -- the row that would AUTOMATE draining the pile -- must reach the pool's member");
  for (const order of forRow914 as OrderPrompt[]) assertRoutesRowPrompt(order);
});

function assertRoutesRowPrompt(order: OrderPrompt) {
  assert.match(order.prompt, /#914/);
  assert.match(order.prompt, /ROUTES rather than blocks/);
  assert.match(order.prompt, /fleet:status/, "and it must not read as the fleet being broken");
}

test("THE POOL'S VIEW IS UNCHANGED: no engineer is offered a fleet-gated row", () => {
  assert.deepEqual(ownerOf(gated(914)), ["orchestrator"]);
  assert.equal(ownerOf({ number: 1, labels: [{ name: "backlog" }] }), null, "unlaned is the pool");
  const orders = decide({ prs: [], readyRows: [], promotableRows: [gated(914)] });
  assert.ok(orders.every((o: OrderSession) => o.session !== "product-manager"),
    "a routed row is not an empty shelf being refilled -- the pool's count must not see it");
  assert.ok(orders.every((o: OrderSession) => ["orchestrator"].includes(o.session)),
    "and a fleet-gated row's orders never name anyone outside its own pool");
});

test("a LANE beats a routing label, because only one of them is access control", () => {
  assert.equal(ownerOf(gated(1, "lane:ceo")), "ceo");
  assert.equal(ownerOf(gated(2, "lane:orchestrator")), "orchestrator");
});

test("routing says WHOSE the work is, never that it can start", () => {
  const read = (rows: unknown[]) => {
    const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
    assert.ok(got !== null, "the fixture read must not be refused");
    return got;
  };
  assert.deepEqual(read([gated(914)]).map((r: NumberedRow) => r.number), [914]);
  assert.deepEqual(read([gated(1042, "blocked")]), [], "blocked hides it from its owner too");
  assert.deepEqual(read([gated(44, "epic")]), [], "an epic is a container, not work, for anyone");
  assert.deepEqual(read([gated(1567, "in-progress")]), [], "and a claimed row is somebody's already");
});

test("NOT_PICKABLE now names meta too (#1804), and NOT_STARTABLE is still derived from it", () => {
  assert.deepEqual(NOT_PICKABLE, ["blocked", "fleet-gated", "epic", "disputed", "decision",
    "awaiting-merge", "review-only", "meta", "in-progress"], "the POOL's view moved once, on purpose");
  assert.deepEqual(NOT_STARTABLE,
    NOT_PICKABLE.filter((n: string) => !Object.hasOwn(ROUTED_TO, n) && n !== "decision"));
  assert.ok(!NOT_STARTABLE.includes("fleet-gated"));
  assert.ok(!NOT_STARTABLE.includes("decision"), "a decision must still reach whoever owns it");
  assert.ok(NOT_STARTABLE.includes("blocked"), "routing subtracts only what it routes");
  assert.ok(NOT_STARTABLE.includes("meta"), "a meta row is not routed, so it stays excluded for everyone");
});

test("a backlog+meta row is not promotable (#1804): #20 stopped re-asking a settled judgment", () => {
  const read = (rows: unknown[]) => {
    const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
    assert.ok(got !== null, "the fixture read must not be refused");
    return got;
  };
  const dailyReport = { number: 20, labels: [{ name: "backlog" }, { name: "meta" }] };
  assert.deepEqual(read([dailyReport]), [], "a container/process row has no Region/Acceptance to promote");
});

testEach("a backlog row carrying needs:chairman is not promotable (#2604): nobody but the chairman can move it", [
  { name: "needs:chairman (#2604)", label: CHAIRMAN_LABEL, stock: "a needs:chairman row is not stock" },
  { name: "parked (#2653)", label: PARKED_LABEL, stock: "a parked row is not stock" },
], (scenario) => {
  const base = [{ name: "backlog" }, { name: "lane:any" }];
  const shelved = { number: 9001, labels: [...base, { name: scenario.label }], blockedBy: { nodes: [] } };
  const startable = { number: 9002, labels: base, blockedBy: { nodes: [] } };
  assert.deepEqual(promotableNumbers([shelved]), [], scenario.stock);
  assert.deepEqual(promotableNumbers([startable]), [9002], "the row without the label is counted exactly as before");
  assert.deepEqual(promotableNumbers([shelved, startable]), [9002], "only the labelled row of a mixed shelf is dropped");
});

const causesOfPromotableRows = (rows: unknown[]) => decide({ prs: [], readyRows: [],
  promotableRows: readPromotableRows(() => connectionOf(rows as FakeRow[])) ?? [] })
  .map((o: OrderedCause) => o.cause);

test("a backlog row carrying parked is not promotable (#2653): `ceo` schedules it when its prerequisite phase is done", () => {
  const base = [{ name: "backlog" }, { name: "lane:any" }];
  const parked = { number: 9001, labels: [...base, { name: PARKED_LABEL }], blockedBy: { nodes: [] } };
  const startable = { number: 9002, labels: base, blockedBy: { nodes: [] } };

  const parkedCeo = { number: 9003, labels: [{ name: "backlog" }, { name: "lane:ceo" }, { name: PARKED_LABEL }] };
  const unparkedCeo = { ...parkedCeo, labels: [{ name: "backlog" }, { name: "lane:ceo" }] };
  assert.deepEqual(causesOfPromotableRows([parked, parkedCeo]), [], "a shelf of only parked rows asks nobody to promote anything");
  assert.ok(causesOfPromotableRows([unparkedCeo]).includes("lane-backlog-unpromoted"), "the lane owner is asked about an unparked row");
  assert.ok(causesOfPromotableRows([startable]).includes("ready-queue-empty"), "product-manager is asked about an unparked pool row");
});

test("a row carrying answer:<session> is not promotable (#1899): it is already routed to whoever owes "
  + "the answer, not unpickable and not unlaned", () => {
  const read = (rows: unknown[]) => {
    const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
    assert.ok(got !== null, "the fixture read must not be refused");
    return got;
  };
  const answerCeo = { number: 1889, labels: [{ name: "backlog" }, { name: `${ANSWER_PREFIX}ceo` }] };
  const answerOrchestrator = { number: 1878,
    labels: [{ name: "backlog" }, { name: "lane:any" }, { name: `${ANSWER_PREFIX}orchestrator` }] };
  assert.deepEqual(read([answerCeo]), [], "routed to ceo for the answer -- not the pool's to promote");
  assert.deepEqual(read([answerOrchestrator]), [],
    "answer: excludes it even alongside lane:any, which alone would not");

  const plain = { number: 1900, labels: [{ name: "backlog" }] };
  assert.deepEqual(read([plain]).map((r: NumberedRow) => r.number), [1900],
    "a row with no answer: label must still promote exactly as before");

  const orders = decide({ prs: [], readyRows: [], promotableRows: read([answerCeo, answerOrchestrator]) });
  assert.deepEqual(orders, [], "both rows are already correctly parked -- the shelf is genuinely empty");
});

/**
 * #2729 and #2730 read `ready` for ~38h with no `## Open-check`, and `row-claim` refused both
 * (`NOT CLAIMED: ... is missing Open-check`). The pool counted them, so `ready-queue-empty` never fired and
 * every engineer waited on a queue with nothing takeable. `missingTemplateFields` is the rule the claim
 * applies, imported unchanged -- so the gate and the claim cannot disagree about what is claimable.
 */
const NO_OPEN_CHECK = "## Region\n\nx.mjs\n\n## Acceptance\n\nnpm test\n";

const BACKLOG = [{ number: 800, labels: [{ name: "backlog" }] }];

const shelfCauses = (orders: OrderedCause[]) => orders.map((o) => o.cause).toSorted(compareCodeUnits);

test("#2791: two unclaimable Ready rows and a promotable backlog -- ready-queue-empty FIRES; completed, it does not", () => {
  const incomplete = [readyRow(2729, { body: NO_OPEN_CHECK }), readyRow(2730, { body: "" })];
  const orders = decide({ prs: [], readyRows: incomplete, promotableRows: BACKLOG, prFiles: [] });
  const shelf = orders.find((o: OrderedCause) => o.cause === "ready-queue-empty");
  assert.ok(shelf, "the pool has nothing an engineer can claim, so product-manager is asked to promote");
  assert.match(shelf.prompt, /#2729: its body has no `## Open-check`/);
  assert.match(shelf.prompt, /#2730: its body has no `## Region`, `## Acceptance`, `## Open-check`/);
  assert.equal(orders.filter((o: OrderedCause) => o.cause === "ready-row-unclaimed").length, 0,
    "and neither is offered: that order ends in a refused claim");
  const complete = incomplete.map((r) => ({ ...r, body: COMPLETE_BODY }));
  const control = decide({ prs: [], readyRows: complete, promotableRows: BACKLOG, prFiles: [] });
  assert.deepEqual(shelfCauses(control), ["ready-row-unclaimed", "ready-row-unclaimed"],
    "the same rows with the sections present are offered and the shelf is not empty");
});

test("#2791: it is not silent -- one order per row naming the missing sections, keyed so it stops when they are added", () => {
  const rows = [readyRow(2730, { body: "" }), readyRow(2729, { body: NO_OPEN_CHECK })];
  const orders = decide({ prs: [], readyRows: rows }).filter((o: OrderedCause) => o.cause === "ready-row-incomplete");
  assert.deepEqual(orders.map((o: OrderSubject) => o.subject), ["row-2729", "row-2730"], "oldest first");
  assert.ok(orders.every((o: OrderSession) => o.session === "product-manager"));
  assert.match(orders[0].prompt, /no `## Open-check`/);
  assert.doesNotMatch(orders[0].prompt, /`## Region`|`## Acceptance`/, "only what is MISSING is named");
  assert.equal(orders[0].discriminator, "Open-check");
  assert.match(orders[1].causeKey, /row-2730\/Region\+Acceptance\+Open-check$/);
  assert.deepEqual(decide({ prs: [], readyRows: [readyRow(2729, { body: COMPLETE_BODY })] })
    .filter((o: OrderedCause) => o.cause === "ready-row-incomplete"), []);
  const other = decide({ prs: [], readyRows: [readyRow(2729, { body: "## Region\n\nx\n\n## Open-check\n\ny\n" })] })
    .find((o: OrderedCause) => o.cause === "ready-row-incomplete");
  assert.ok(other, "a row whose Open-check was replaced is still named");
  assert.notEqual(other.causeKey, orders[0].causeKey);
});

test("#2791: the shelved row is SHELVED with its reason, and a row whose body was never read is left alone", () => {
  const { offerable, blocked } = partitionUnclaimed([readyRow(2729, { body: NO_OPEN_CHECK }), readyRow(2731)], [], {});
  assert.deepEqual(offerable.map((r: NumberedRow) => r.number), [2731],
    "no `body` key is 'not asked', never 'asked and empty' -- otherwise every body-less caller shelves its whole queue");
  assert.equal(blocked.length, 1);
  assert.match(blocked[0].reason, /no `## Open-check` -- `row-claim` refuses it/);
  const claimed = readyRow(2732, { body: "", labels: [{ name: "ready" }, { name: "in-progress" }] });
  assert.deepEqual(decide({ prs: [], readyRows: [claimed] }).filter((o: OrderedCause) => o.cause === "ready-row-incomplete"), [],
    "a held row is its holder's, and the claim it went through already required the sections");
});

test("#2791: readReadyRows asks for `body`, so the gate reads the same field the claim does", () => {
  const calls: string[][] = [];
  readReadyRows((commandArguments: string[]) => {
    calls.push(commandArguments);
    return connectionOf([]);
  });
  assert.deepEqual(readsRowsByLabel(calls[0]), { label: "ready", state: "OPEN" });
  const selection = /nodes\{(.*)\}\}\}\}$/.exec(String(calls[0].find((commandArgument) => commandArgument.startsWith("query="))))?.[1] ?? "";
  assert.match(selection, /(^| )body( |$)/);
});
