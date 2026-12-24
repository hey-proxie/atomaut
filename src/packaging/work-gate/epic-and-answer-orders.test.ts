// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Epics with no sub-issues, rows that owe an answer, and the lane limits on their orders. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { MAX_ROW_ORDERS_PER_TICK } from "../../work-gate/vocabulary.ts";
import { readOpenRows } from "../../work-gate/reads.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { unfiledEpics, epicOrders, epicRowsOf } from "../../work-gate/causes/rows-epics.ts";
import { answersOwed, answerOrders, withAnswerLabel, bareAnswerLabelOrders, readRowTimeline } from "../../work-gate/causes/rows-answers.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { seedWorld, noGh, epic, owedRow, doneEpic, decide } from "./gate-builders-fixture.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("an epic with no sub-issues is unfiled work; one with children is a real container", () => {
  assert.deepEqual(unfiledEpics([epic(34), epic(1317, 10)]).map((e) => e.number), [34],
    "#1317 has ten children and is doing its job; #34 has none and is hiding capture work");
  assert.deepEqual(unfiledEpics([]), []);
  assert.deepEqual(unfiledEpics(undefined as never), []);
});

test("it fires only when the shelf is EMPTY", () => {
  assert.deepEqual(epicOrders([epic(34)], [{ number: 9 }]), [], "work on the shelf outranks filing more");
  const [order] = epicOrders([epic(34)], []) as { session: string, cause: string, discriminator: string }[];
  assert.equal(order.cause, "epic-unfiled");
  assert.equal(order.session, "product-manager", "filing is product-manager's lane");
  assert.equal(order.discriminator, "34", "keyed on the epic itself, not the shelf depth");
});

test("the epic is the discriminator: filing an unrelated epic must not move another's causeKey", () => {
  const before = epicOrders([epic(34), epic(29), epic(31)], []) as
    { causeKey: string, discriminator: string }[];
  const after = epicOrders([epic(34), epic(29)], []) as { causeKey: string, discriminator: string }[];
  const keyFor = (orders: { discriminator: string, causeKey: string }[], n: number) =>
    orders.find((o) => o.discriminator === String(n))?.causeKey;
  assert.equal(keyFor(before, 34), keyFor(after, 34),
    "#34's own causeKey must survive #31 being filed, or JUDGMENT_TTL_MS can never protect it");
  assert.equal(keyFor(before, 29), keyFor(after, 29), "same for #29");
  assert.equal(keyFor(after, 31), undefined, "#31 is filed now -- its own order should be gone");
});

test("one order per unfiled epic, capped", () => {
  const many = Array.from({ length: MAX_ROW_ORDERS_PER_TICK + 3 }, (_, i) => epic(i + 1));
  assert.equal(epicOrders(many, []).length, MAX_ROW_ORDERS_PER_TICK,
    "a deep unfiled backlog still recruits product-manager once per tick, not once per epic");
});

test("a fully-filed backlog of epics says nothing at all", () => {
  assert.deepEqual(epicOrders([epic(1317, 10), epic(2, 3)], []), []);
  assert.deepEqual(epicOrders([], []), [], "and no epics at all is not a finding either");
});

test("the prompt points at the fleet, because that is where the idle capacity is", () => {
  const [order] = epicOrders([epic(34)], []) as { prompt: string }[];
  assert.match(order.prompt, /fleet-gated` epic is where the idle capacity is/);
  assert.match(order.prompt, /--parent 34/, "the epic->child link must be DATA, not prose");
  assert.match(order.prompt, /leaving it whole and recording why is a valid answer/,
    "some epics are correctly whole; a cause that demands splits would manufacture bad rows");
  assert.match(order.prompt, /READ ITS OWN RECENT COMMENTS FIRST/,
    "a durable answer already on the epic must not be re-derived from scratch");
});

test("#4042: the epics are the open rows labelled epic, read from the all-open list and not by a call of their own", () => {
  const rows = [epic(34), { number: 7, title: "row", labels: [{ name: "backlog" }] }, doneEpic(2899, 13)];
  assert.deepEqual(epicRowsOf(rows).map((e: { number: number }) => e.number), [34, 2899]);
  assert.deepEqual(epicRowsOf([]), [], "a refused all-open read is [] upstream, and no epic is invented from it");
});

test("epic-unfiled is classified in all three registries", () => {
  assert.ok(CAUSES.includes("epic-unfiled"));
  assert.ok(START_CAUSES.includes("epic-unfiled"),
    "splitting an epic MANUFACTURES work, which is what a drain window exists to stop");
});

test("a row labelled answer:<session> wakes THAT session, not the pool", () => {
  const [order] = answerOrders([owedRow(914, "product-manager")]) as
    { session: string, cause: string, prompt: string }[];
  assert.equal(order.session, "product-manager");
  assert.equal(order.cause, "answer-owed");
  assert.match(order.prompt, /#914/);
  assert.match(order.prompt, /remove its `answer:product-manager` label/,
    "removing the label IS the act of answering -- there must be no second state to maintain");
});

test("two sessions owing answers get one order each, never one combined", () => {
  const owed = answersOwed([owedRow(1, "ceo"), owedRow(2, "product-manager"), owedRow(3, "ceo")]);
  assert.deepEqual([...owed.keys()].sort(), ["ceo", "product-manager"]);
  assert.deepEqual(owed.get("ceo")?.map((r: { number: number }) => r.number), [1, 3]);
  assert.equal(answerOrders([owedRow(1, "ceo"), owedRow(2, "product-manager")]).length, 2);
});

test("EACH ROW IS ITS OWN QUESTION, so answering one does not re-ask the others", () => {
  const both = answerOrders([owedRow(1, "ceo"), owedRow(2, "ceo")]) as { causeKey: string }[];
  assert.deepEqual(both.map((o) => o.causeKey),
    ["ceo/answer-owed/row-1", "ceo/answer-owed/row-2"]);
  const after = answerOrders([owedRow(1, "ceo")]) as { causeKey: string }[];
  assert.equal(after[0].causeKey, both[0].causeKey,
    "row 1's key is UNCHANGED by row 2 being answered -- that is the whole point");
});

test("a bare `answer:` names no session and is ignored", () => {
  assert.equal(answersOwed([{ number: 1, labels: [{ name: "answer:" }] }]).size, 0);
  assert.equal(answersOwed([{ number: 1, labels: [{ name: "answer: " }] }]).size, 0);
});

test("rows owing nobody an answer produce nothing", () => {
  assert.deepEqual(answerOrders([{ number: 1, labels: [{ name: "backlog" }] }]), []);
  assert.deepEqual(answerOrders([]), []);
  assert.deepEqual(answerOrders(undefined as never), []);
});

test("it is delivered BEFORE every other cause", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [],
    answerOwed: [owedRow(914, "product-manager")] }) as { cause: string }[];
  assert.equal(orders[0].cause, "answer-owed");
});

test("answer-owed is a WAKE cause and a FINISH cause, unlike the other three", () => {
  assert.ok(CAUSES.includes("answer-owed"));
  assert.ok(!START_CAUSES.includes("answer-owed"), "a drain must not withhold an answer someone waits on");
});

/**
 * #2711: THE NATURAL NEIGHBOUR OF `answerOrders`. That cause wakes the NAMED session to answer; a bare
 * label with nothing posted since gives the addressee no way to tell a real question from a mistake, so
 * this wakes the row's own HOLDER instead, to post the question or remove the label. Live evidence:
 * `worker-2632` added `answer:ceo` to its own PR #2649 twice with no comment either time.
 * @param n the row's issue number
 * @param holder the session that holds the row
 * @param owed the session named by the bare `answer:` label
 */
const holderRow = (n: number, holder: string, owed: string) => ({ number: n,
  labels: [{ name: `${SESSION_PREFIX}${holder}` }, { name: `${ANSWER_PREFIX}${owed}` }] });

type TimelineEvent = { event: "labeled" | "unlabeled" | "commented"; label?: string; at: string };

/**
 * Row `number` in the fake code host's world, with the label events and comments of its timeline at the times given.
 * @param number the row's issue number
 * @param events the label events and comments of its timeline, each with its time
 */
const timelineOf = (number: number, ...events: TimelineEvent[]) => {
  const world = seedWorld();
  const row = fakeRow(world, number);
  world.rows.set(number, row);
  world.gate.events.set(number, events.filter((e) => e.event !== "commented").map((e) => ({ event: e.event as "labeled" | "unlabeled", label: e.label!, actor: null, at: e.at })));
  for (const e of events.filter((candidate) => candidate.event === "commented")) row.comments.push({ id: world.nextCommentId++, body: "", createdAt: e.at });
  return world;
};

test("readRowTimeline reads the row's timeline from the code host and refuses rather than reporting an empty timeline", () => {
  timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" });
  assert.deepEqual(readRowTimeline(2649, noGh),
    [{ event: "labeled", label: { name: "answer:ceo" }, created_at: "2026-09-26T12:42:47Z" }]);
  const refused = timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" });
  refused.gate.events.set(2649, new Error("HTTP 404"));
  assert.equal(readRowTimeline(2649, noGh), null,
    "a refused read is null, never [] -- [] would read every bare label on it as unexplained");
});

test("a bare `answer:` label wakes the row's own HOLDER, never the addressee named in it", () => {
  timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" });
  const [order] = bareAnswerLabelOrders([holderRow(2649, "worker-2632", "ceo")], noGh) as
    { session: string, cause: string, causeKey: string }[];
  assert.equal(order.session, "worker-2632", "the holder is woken, never `ceo`, who has nothing to answer");
  assert.equal(order.cause, "answer-label-unexplained");
  assert.match(order.causeKey, /^worker-2632\/answer-label-unexplained\/row-2649\/ceo\//);
});

test("a comment posted at or after the label answers it, and nothing fires", () => {
  timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" }, { event: "commented", at: "2026-09-26T12:42:47Z" });
  assert.deepEqual(bareAnswerLabelOrders([holderRow(2649, "worker-2632", "ceo")], noGh), []);
});

test("a row nobody currently holds has nobody this cause can wake", () => {
  timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" });
  assert.deepEqual(
    bareAnswerLabelOrders([{ number: 2649, labels: [{ name: "answer:ceo" }] }], noGh), []);
});

test("answer-label-unexplained is FINISH and an ACTION cause, `claim-stalled`'s own classification", () => {
  assert.ok(CAUSES.includes("answer-label-unexplained"));
  assert.ok(!START_CAUSES.includes("answer-label-unexplained"),
    "its subject is a row the holder already holds, which a drain exists to land");
  assert.ok(!JUDGMENT_CAUSES.includes("answer-label-unexplained"),
    "the two remedies -- post the question, remove the label -- are one command each, not a standing "
    + "judgment to re-ask");
});

test("readOpenRows refuses rather than reporting an empty tracker", () => {
  assert.equal(readOpenRows(() => { throw new Error("HTTP 502"); }), null);
  assert.equal(readOpenRows(() => "not json"), null);
  const rows = [owedRow(914, "ceo"), { number: 2, labels: [{ name: "backlog" }] }];
  assert.equal(readOpenRows(() => JSON.stringify(rows))?.length, 2, "it returns EVERY open row...");
  assert.deepEqual(withAnswerLabel(rows).map((r: { number: number }) => r.number), [914],
    "...and each cause filters it, so one read serves both");
});

test("one row leaving a lane does not reopen judgment on the rows that stayed", () => {
  const row = (n: number) => ({ number: n, labels: [{ name: "backlog" }, { name: "lane:ceo" }] });
  const five = decide({ prs: [], readyRows: [], promotableRows: [row(1), row(2), row(3)] })
    .filter((o: { cause: string }) => o.cause === "lane-backlog-unpromoted");
  const four = decide({ prs: [], readyRows: [], promotableRows: [row(1), row(2)] })
    .filter((o: { cause: string }) => o.cause === "lane-backlog-unpromoted");

  assert.deepEqual(five.map((o: { causeKey: string }) => o.causeKey),
    ["ceo/lane-backlog-unpromoted/row-1", "ceo/lane-backlog-unpromoted/row-2",
      "ceo/lane-backlog-unpromoted/row-3"]);
  assert.deepEqual(four.map((o: { causeKey: string }) => o.causeKey), five.slice(0, 2)
    .map((o: { causeKey: string }) => o.causeKey),
    "#3 leaving changes NOTHING about #1 and #2 -- under the old count key every one of them moved");
});

test("a lane's orders are capped like every other row order", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ number: i + 1,
    labels: [{ name: "backlog" }, { name: "lane:ceo" }] }));
  const orders = decide({ prs: [], readyRows: [], promotableRows: many })
    .filter((o: { cause: string }) => o.cause === "lane-backlog-unpromoted");
  assert.equal(orders.length, MAX_ROW_ORDERS_PER_TICK);
});
