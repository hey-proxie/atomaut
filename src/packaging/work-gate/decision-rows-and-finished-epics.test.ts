// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Decision rows and their owners, and finished epics: an epic whose children are all closed. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { MAX_ROW_ORDERS_PER_TICK, ownerOf } from "../../work-gate/vocabulary.ts";
import { unfiledEpics, finishedEpics, finishedEpicOrders, epicRowsOf, doneWhenLines } from "../../work-gate/causes/rows-epics.ts";
import { blockedWithoutReferent, blockedReferentOrders } from "../../work-gate/causes/rows-answers.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { epic, owned, doneEpic, decide } from "./gate-builders-fixture.ts";
import type { OrderCauseKey, OrderedCause, OrderPrompt, OrderSession, OrderSubject } from "./index.types.ts";
import type { FinishedEpicOrder, FinishedEpicRoute, SessionAndCauseKey } from "./decision-rows-and-finished-epics.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * A DECISION NOBODY CAN SEE IS NOT A DECISION -- the fourth instance of one defect.
 *
 *   `fleet-gated`  not the pool's | IS orchestrator's         -- #1770
 *   `blocked`      not startable  | a claim with no referent  -- #1780
 *   `epic`         not pickable   | nobody has FILED it       -- #1784
 *   `decision`     not startable  | SOMEONE OWES A DECISION   -- this
 *
 * MEASURED 2026-09-21: four `decision` rows open, NOT ONE visible to any cause. #1734 ("the gate can
 * only see GitHub objects") had sat unreachable for days while being cited repeatedly as awaiting a
 * ruling. #1817 was filed BY THIS SESSION for `ceo`, carrying `decision` + `lane:ceo` -- a label pair
 * that guaranteed `ceo` would never be told about it.
 * @param n the row's issue number
 * @param extra further label names the row carries
 */
const decisionRow = (n: number, ...extra: string[]) => ({ number: n, title: `row ${n}`,
  labels: [{ name: "backlog" }, { name: "decision" }, ...extra.map((name) => ({ name }))] });

test("a laned decision reaches its lane owner; an unlaned one reaches product-manager", () => {
  assert.equal(ownerOf(decisionRow(1817, "lane:ceo")), "ceo");
  assert.equal(ownerOf(decisionRow(1734)), "product-manager",
    "an UNOWNED decision is a filing gap, and lane labels are product-manager's brief");
  assert.equal(ownerOf({ number: 1, labels: [{ name: "backlog" }] }), null,
    "and an ordinary backlog row is still the pool's");
});

test("every decision row produces an order for its owner", () => {
  const orders = decide({ prs: [], readyRows: [],
    promotableRows: [decisionRow(1817, "lane:ceo"), decisionRow(1734)] }) as
    SessionAndCauseKey[];
  assert.deepEqual(orders.map((o) => o.session).toSorted(compareCodeUnits), ["ceo", "product-manager"]);
  assert.ok(orders.some((o) => o.causeKey.endsWith("row-1734")));
});

test("the owner set is DERIVED from the rows, so a new ownerOf case cannot go unrouted", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [decisionRow(9)] }) as
    OrderSession[];
  assert.deepEqual(orders.map((o) => o.session), ["product-manager"]);
});

test("the empty-shelf prompt asks whether a row is STILL TRUE, and to record what it found", () => {
  const shelf = decide({ prs: [], readyRows: [],
    promotableRows: [{ number: 1731, labels: [{ name: "backlog" }] }] })
    .find((o: OrderedCause) => o.cause === "ready-queue-empty") as OrderPrompt;
  assert.match(shelf.prompt, /IS IT STILL TRUE\?/);
  assert.match(shelf.prompt, /RECORD WHAT YOU FOUND, ON THE ROWS YOU EXAMINED/);
  assert.match(shelf.prompt, /Promoting nothing and saying why\s+is a valid answer/,
    "the guarantee that doing nothing is legitimate must survive both additions");
});

test("the comment-only option requires a `Not-before:` horizon", () => {
  const [order] = blockedReferentOrders([{ number: 1520, title: "rehearsal count",
    labels: [{ name: "blocked" }] }], [], "2026-09-21") as OrderPrompt[];
  for (const pattern of [/AND ADD A `Not-before:` FOR WHEN IT SHOULD NEXT BE\s+RE-CHECKED/, /NOT OPTIONAL/]) {
    assert.match(order.prompt, pattern);
  }
  assert.doesNotMatch(order.prompt, /DOES NOT STOP THIS BEING ASKED AGAIN/,
    "the old instruction told the org the loop was deliberate -- it must not survive");
});

test("an explained wait WITH a horizon goes quiet, and comes back once", () => {
  const explained = { number: 1520, labels: [{ name: "blocked" }],
    body: "Not-before: 2026-09-28\n\nwaits on the run count reaching 20" };
  assert.deepEqual(blockedWithoutReferent([explained], "2026-09-21"), [],
    "quiet while the horizon stands");
  assert.equal(blockedWithoutReferent([explained], "2026-09-28").length, 1,
    "and asked ONCE more when it passes -- an unexaminable wait is the kind that quietly becomes true");
});

test("every order names the owner's OTHER actionable rows", () => {
  const [first] = decide({ prs: [], readyRows: [],
    promotableRows: [owned(1768), owned(1663), owned(914)] }) as OrderPrompt[];
  assert.match(first.prompt, /YOU ALSO OWN 2 OTHER ACTIONABLE ROW\(S\): #1663, #914/);
  assert.match(first.prompt, /DO NOT END YOUR TURN THERE/);
  assert.match(first.prompt, /ONE ORDER PER TICK/,
    "a session must know the others are not arriving in a minute, or waiting looks reasonable");
});

test("the row itself is never listed among its own others", () => {
  const orders = decide({ prs: [], readyRows: [],
    promotableRows: [owned(1), owned(2)] }) as OrderPrompt[];
  assert.doesNotMatch(orders[0].prompt, /ROW\(S\): #1\b/, "#1's order must not tell it to also do #1");
  assert.match(orders[0].prompt, /ROW\(S\): #2/);
  assert.match(orders[1].prompt, /ROW\(S\): #1/);
});

test("a lone row says nothing about others, rather than an empty list", () => {
  const [only] = decide({ prs: [], readyRows: [], promotableRows: [owned(914)] }) as OrderPrompt[];
  assert.doesNotMatch(only.prompt, /YOU ALSO OWN/,
    "an owner with one row must not be told to go and do the rest of nothing");
});

test("the causeKey is STILL per row -- both properties, neither traded", () => {
  const orders = decide({ prs: [], readyRows: [],
    promotableRows: [owned(1768), owned(1663)] }) as OrderCauseKey[];
  assert.deepEqual(orders.map((o) => o.causeKey),
    ["ceo/lane-backlog-unpromoted/row-1768", "ceo/lane-backlog-unpromoted/row-1663"]);
});

test("#1848: every child closed is FINISHED; part-done and never-filed are not", () => {
  assert.deepEqual(finishedEpics([doneEpic(1317, 10), epic(149, 6), epic(69)]).map((epicRow) => epicRow.number), [1317],
    "#1317 is 10/10 -- done. #149 is 6 children with none closed. #69 has none at all, which is "
    + "unfiledEpics' finding, not this one");
  assert.deepEqual(finishedEpics([]), []);
  assert.deepEqual(finishedEpics(undefined as never), []);
});

test("#1848: THE TWO CAUSES ARE DISJOINT -- no epic is ever both unfiled and finished", () => {
  const population = [epic(69), epic(149, 6), doneEpic(1317, 10), doneEpic(31)];
  const unfiled = unfiledEpics(population).map((epicRow) => epicRow.number);
  const finished = finishedEpics(population).map((epicRow) => epicRow.number);
  assert.deepEqual(unfiled, [69]);
  assert.deepEqual(finished, [1317, 31]);
  assert.deepEqual(unfiled.filter((n) => finished.includes(n)), [],
    "an epic with zero children must never also count as finished");
});

test("#1848: a WAITING epic is waiting, not finished -- #1780's filter, same as unfiledEpics", () => {
  const held = { ...doneEpic(57, 3), body: "Not-before: 2099-01-01\n" };
  assert.deepEqual(finishedEpics([held]), [],
    "a recorded waiting condition means the answer is already known; asking again is how #57 got "
    + "re-litigated after correctly declining");
  assert.deepEqual(finishedEpics([{ ...doneEpic(58, 3), blockedBy: { nodes: [{ number: 5, state: "OPEN" }] } }]), [],
    "a real blockedBy edge counts too, not only the date field -- and the shape is GraphQL's "
    + "`{ nodes: [...] }`, which my first fixture got wrong and the test caught");
  assert.deepEqual(finishedEpics([{ ...doneEpic(59, 3), blockedBy: { nodes: [{ number: 5, state: "CLOSED" }] } }])
    .map((epicRow) => epicRow.number), [59],
    "POSITIVE CONTROL: a CLOSED blocker is not a wait, or a finished epic would be hidden for ever "
    + "by an edge that resolved months ago");
});

test("#1848: it goes to product-manager, keyed per epic", () => {
  const [order] = finishedEpicOrders([doneEpic(1317, 10)]) as
    FinishedEpicRoute[];
  assert.equal(order.cause, "epic-finished");
  assert.equal(order.session, "product-manager", "filing is product-manager's lane");
  assert.equal(order.discriminator, "1317");
  assert.equal(order.causeKey, "product-manager/epic-finished/epic-1317",
    "#1799: keyed on the epic, so closing an unrelated one does not re-litigate this judgment");
});

const REAL_SUMMARY_MOVES_EPIC = { completed: 13, percentCompleted: 100, total: 13 };

const REAL_SUMMARY_BARE_EPIC = { completed: 23, percentCompleted: 100, total: 23 };

const DONE_WHEN_2899 = "## What it is\n\nx\n\n## Done-when\n\n1. The gate raises it.\n2. **A live reading** after it merges.\n\n## Fleet\n\nNo.\n";

const finishedMovesEpic = { number: 2899, title: "atomaut moves", labels: [{ name: "epic" }, { name: "out-of-release" }],
  subIssuesSummary: REAL_SUMMARY_MOVES_EPIC, body: DONE_WHEN_2899 };

const finishedBareEpic = { number: 69, title: "epic 69", labels: [{ name: "epic" }], subIssuesSummary: REAL_SUMMARY_BARE_EPIC, body: "no sections here\n" };

test("#4042: a 13-of-13 epic is ordered with a Ready row on the shelf -- the inverse of #1848's pin", () => {
  const rows = [{ number: 9, title: "claimable", labels: [{ name: "ready" }] }, finishedMovesEpic];
  const orders = decide({ prs: [], readyRows: [{ number: 9, title: "claimable" }], epics: epicRowsOf(rows),
    promotableRows: [], chairmanBlocked: [] }).filter((o: OrderedCause) => o.cause === "epic-finished") as
    FinishedEpicOrder[];
  assert.equal(orders.length, 1, "exactly one order, with the shelf non-empty");
  assert.equal(orders[0].session, "product-manager");
  assert.equal(orders[0].subject, "epic-2899");
  assert.match(orders[0].prompt, /13 of 13/);
});

test("#4042: the order quotes the epic's own Done-when lines, and says so when there are none", () => {
  const [order] = finishedEpicOrders([finishedMovesEpic]) as OrderPrompt[];
  assert.match(order.prompt, /> 1\. The gate raises it\./);
  assert.match(order.prompt, /> 2\. \*\*A live reading\*\* after it merges\./);
  assert.doesNotMatch(order.prompt, /Fleet|What it is/, "the quote stops at the next heading and starts at Done-when");
  const [bare] = finishedEpicOrders([finishedBareEpic]) as OrderPrompt[];
  assert.match(bare.prompt, /NO `## Done-when` SECTION/, "an epic with nothing to check against says so, rather than quoting nothing");
  assert.match(bare.prompt, /23 of 23/);
});

test("#4042 POSITIVE CONTROLS: 18 of 19, 0 of 0 and a waiting epic yield none, so the firing is selective and not 'every epic'", () => {
  const part = { ...finishedMovesEpic, number: 1, subIssuesSummary: { completed: 18, percentCompleted: 94, total: 19 } };
  const none = { ...finishedMovesEpic, number: 2, subIssuesSummary: { completed: 0, percentCompleted: 0, total: 0 } };
  const waiting = { ...finishedMovesEpic, number: 3, body: "Not-before: 2099-01-01\n" };
  assert.deepEqual(finishedEpicOrders([part]), [], "18 of 19 has a child open");
  assert.deepEqual(finishedEpicOrders([none]), [], "0 of 0 is `epic-no-children`'s, which `unfiledEpics` already asks");
  assert.deepEqual(finishedEpicOrders([waiting]), [], "a waiting epic is waiting (finishedEpics' filter stands)");
  assert.deepEqual(finishedEpicOrders([part, none, waiting, finishedMovesEpic, finishedBareEpic]).map((o: OrderSubject) => o.subject),
    ["epic-2899", "epic-69"], "and in one population only the two finished epics are ordered");
});

test("#4042: doneWhenLines reads the section and nothing around it", () => {
  assert.deepEqual(doneWhenLines(DONE_WHEN_2899), ["1. The gate raises it.", "2. **A live reading** after it merges."]);
  assert.deepEqual(doneWhenLines("### Done when\n- a\n"), ["- a"], "any heading depth, and 'Done when' with a space");
  assert.deepEqual(doneWhenLines("## Region\nx\n"), []);
  assert.deepEqual(doneWhenLines(undefined), []);
  assert.equal(doneWhenLines(`## Done-when\n${"x\n".repeat(40)}`).length, 12, "capped, so one long epic cannot flood the order");
  assert.ok(doneWhenLines(`## Done-when\n${"y".repeat(900)}\n`)[0].length < 410);
});

test("#1848: THE ORDER ASKS, IT DOES NOT ASSERT -- 'file the next tranche' must survive as an answer", () => {
  const [order] = finishedEpicOrders([doneEpic(34, 2)]) as OrderPrompt[];
  for (const [pattern, why] of [
    [/never been filed/, "the unfiled-supply reading must be offered explicitly"],
    [/--parent 34/, "and the epic->child link stays DATA, not prose"],
    [/2 of 2/, "the counts it judged on are in the prompt, not left to be re-read"],
    [/RECORD THE ANSWER ON THE EPIC/, "or the next reader re-derives a judgment already made -- #1799's whole finding"],
  ] as const) assert.match(order.prompt, pattern, why);
});

test("#1848 POSITIVE CONTROL: a backlog with nothing finished says nothing at all", () => {
  assert.deepEqual(finishedEpicOrders([epic(69), epic(149, 6)]), [],
    "this cause must be capable of finding nothing, or product-manager learns to ignore it");
  assert.deepEqual(finishedEpicOrders([]), []);
});

test("#1848: one order per finished epic, capped like every other row cause", () => {
  const many = Array.from({ length: MAX_ROW_ORDERS_PER_TICK + 3 }, (_, i) => doneEpic(i + 1));
  assert.equal(finishedEpicOrders(many).length, MAX_ROW_ORDERS_PER_TICK,
    "nine finished epics in one tick must not become nine orders");
});
