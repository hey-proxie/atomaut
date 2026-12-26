// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Open rows that are not on Project 1, and the membership read that tells a refusal from an empty board. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { rowsOffBoardOrSay } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { readRowsOffBoard, rowsOffBoard, rowOffBoardOrders, ROW_OFF_BOARD_GRACE_MS } from "../../work-gate/causes/rows-off-board.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { decide } from "./gate-builders-fixture.ts";
import type { OrderedCause } from "./index.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

const NOW_MS = Date.parse("2026-09-26T12:00:00Z");

const MINUTE_MS = 60_000;

const key = (rows: [number, boolean][]) => rowOffBoardOrders(rows.map(([n, on]) => boardFacts(n, on)), NOW_MS)[0]?.causeKey;

/**
 * One open row's facts as `readRowsOffBoard` reads them; `ageMs` is how long ago it was created.
 * @param number the issue number
 * @param onBoard whether the row is on the project board, or null when unread
 * @param ageMs how long ago the row was created
 */
function boardFacts(number: number, onBoard: boolean | null, ageMs = 60 * MINUTE_MS) {
  return { number, title: `row ${number}`, createdMs: NOW_MS - ageMs, onBoard };
}

/**
 * One `repository.issues` node as GitHub returns it: the projects an issue is an item of, by number.
 * @param number the issue number
 * @param projects the project numbers the issue is an item of
 * @param options the optional fields of the node
 * @param options.createdAt when the issue was created
 * @param options.totalCount how many projects the node reports
 */
function issueNode(number: number, projects: number[], { createdAt = "2026-09-26T08:00:00Z", totalCount = projects.length } = {}) {
  return { number, title: `row ${number}`, createdAt,
    projectItems: { totalCount, nodes: projects.map((n) => ({ project: { number: n } })) } };
}

/** A `gh` fake serving `pages` in order, recording every argv it was asked. */
function graphqlPages(pages: unknown[]) {
  const calls: string[][] = [];
  const run = (commandArguments: string[]) => {
    calls.push(commandArguments);
    const page = pages[calls.length - 1];
    if (page === undefined) throw new Error("asked for a page the fake does not have");
    return JSON.stringify(page);
  };
  return { run, calls };
}

const page = (nodes: unknown[], next: string | null = null) => ({ data: { repository: { issues: { nodes,
  pageInfo: { hasNextPage: next !== null, endCursor: next } } } } });

test("#2075 DONE-WHEN 1: an open row with no Project 1 item yields ONE row-off-board order for product-manager naming it", () => {
  const orders = rowOffBoardOrders([boardFacts(2068, false), boardFacts(2028, true)], NOW_MS);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].session, "product-manager");
  assert.equal(orders[0].cause, "row-off-board");
  assert.match(orders[0].prompt, /#2068 row 2068/);
  assert.doesNotMatch(orders[0].prompt, /#2028/, "the boarded row is not named: the order is about the absent one");
  assert.match(orders[0].prompt, /DOES NOT BOARD THE ROW FOR YOU/, "it reports; the Status is a judgment and is not made here");
});

test("#2075 DONE-WHEN 2 (the half that matters): a board where every open row is boarded emits NO order", () => {
  assert.deepEqual(rowOffBoardOrders([boardFacts(1, true), boardFacts(2, true)], NOW_MS), []);
  assert.deepEqual(rowOffBoardOrders([], NOW_MS), [], "an empty tracker is not a finding either");
  assert.deepEqual(rowOffBoardOrders(undefined, NOW_MS), [], "could not ask is silence, and the tick says so on stderr");
  assert.deepEqual(rowOffBoardOrders(undefined, NOW_MS), [], "not asked at all is silence too");
  assert.equal(rowOffBoardOrders([boardFacts(1, true), boardFacts(2, false)], NOW_MS).length, 1);
});

test("#2075 DONE-WHEN 3 (freshness): a row on the board that was added seconds ago is NOT reported, and neither is a row too young to have been boarded", () => {
  const { run, calls } = graphqlPages([page([issueNode(2075, [1], { createdAt: "2026-09-26T11:59:30Z" })])]);
  const facts = readRowsOffBoard(run);
  assert.deepEqual(rowsOffBoard(facts!, NOW_MS), [], "the issue's own projectItems says it is on Project 1");
  assert.ok(calls.every((argv) => argv[0] === "api" && argv[1] === "graphql" && !argv.join(" ").includes("item-list")),
    "the board LISTING, which lagged ~4 minutes behind an add, is never read");
  const young = boardFacts(2100, false, ROW_OFF_BOARD_GRACE_MS - 1);
  assert.deepEqual(rowsOffBoard([young], NOW_MS), [], "younger than the grace: row-file may still be about to add it");
  assert.deepEqual(rowsOffBoard([{ ...young, createdMs: NOW_MS - ROW_OFF_BOARD_GRACE_MS }], NOW_MS).map((r) => r.number), [2100],
    "POSITIVE CONTROL: at the grace it is reported, so the filter is a boundary and not a blanket");
});

test("#2075: the causeKey names the SET -- it changes when the set changes and does not when it does not", () => {
  assert.equal(key([[2068, false], [2070, false]]), "product-manager/row-off-board/2068.2070");
  assert.equal(key([[2070, false], [2068, false]]), key([[2068, false], [2070, false]]), "order of the read does not mint a new key");
  assert.equal(key([[2068, false], [2070, false], [9, true]]), key([[2068, false], [2070, false]]),
    "boarded rows joining or leaving the population do not change it");
  assert.notEqual(key([[2068, false], [2070, false]]), key([[2068, false]]), "a row boarded leaves the set: a new question");
  assert.notEqual(key([[2068, false], [2070, false]]), key([[2068, false], [2071, false]]),
    "same size, different rows: a count would collide (#1799)");
});

test("#2075: a row whose membership could not be told is neither reported off the board nor counted boarded", () => {
  assert.deepEqual(rowsOffBoard([boardFacts(7, null)], NOW_MS), []);
  const truncated = issueNode(8, [5, 6], { totalCount: 11 });
  const [offBoard] = readRowsOffBoard(graphqlPages([page([truncated])]).run)!;
  assert.equal(offBoard.onBoard, null, "a partial item list is not proof of absence");
});

test("#2075: readRowsOffBoard reads membership of PROJECT 1 specifically, across pages", () => {
  const { run, calls } = graphqlPages([
    page([issueNode(1, [1]), issueNode(2, [])], "cursor-1"),
    page([issueNode(3, [2]), issueNode(4, [2, 1])]),
  ]);
  const facts = readRowsOffBoard(run)!;
  assert.deepEqual(facts.map((f) => [f.number, f.onBoard]), [[1, true], [2, false], [3, false], [4, true]],
    "an item on some OTHER project (3) is not an item on Project 1");
  assert.equal(calls.length, 2);
  assert.ok(!calls[0].join(" ").includes("after="), "the first page has no cursor");
  assert.ok(calls[1].includes("after=cursor-1"), "the second page is asked with the first's cursor");
  assert.deepEqual(rowsOffBoard(facts, NOW_MS).map((r) => r.number), [2, 3]);
});

test("#2075: a refused, errored, malformed or never-ending read is `null` -- never an empty board", () => {
  assert.equal(readRowsOffBoard(() => { throw new Error("HTTP 403"); }), null, "gh exited non-zero");
  assert.equal(readRowsOffBoard(() => "not json"), null);
  assert.equal(readRowsOffBoard(() => JSON.stringify({ data: { repository: null } })), null);
  assert.equal(readRowsOffBoard(() => JSON.stringify({ ...page([issueNode(1, [1])]), errors: [{ message: "boom" }] })), null,
    "errors beside data is refused before data is trusted (#555)");
  const forever = () => JSON.stringify(page([issueNode(1, [1])], "more"));
  assert.equal(readRowsOffBoard(forever), null, "a list still paging at the cap is not a whole list");
  const oneRowRead = graphqlPages([page([issueNode(1, [1])])]);
  assert.ok(Array.isArray(readRowsOffBoard(oneRowRead.run)));
});

test("#2075: rowsOffBoardOrSay says on stderr when it could not ask, and is silent when it did", () => {
  const refusedLines: string[] = [];
  const refused = rowsOffBoardOrSay((line: string) => { refusedLines.push(line); }, [], () => { throw new Error("gh exited 4: not logged in"); });
  assert.equal(refused, null);
  assert.match(refusedLines.join(""), /CANNOT ASK which open rows are off Project 1.*not a clean board/);
  const answeredLines: string[] = [];
  const oneRowPage = graphqlPages([page([issueNode(1, [1])])]);
  const answered = rowsOffBoardOrSay((line: string) => { answeredLines.push(line); }, [], oneRowPage.run);
  assert.ok(Array.isArray(answered), "the control: a healthy page is read");
  assert.deepEqual(answeredLines, [], "a read that answered says nothing");
});

test("#2075: row-off-board is a JUDGMENT cause and FINISH, and `decide` emits it from `offBoard` and from nothing else", () => {
  assert.ok(CAUSES.includes("row-off-board"));
  assert.ok(JUDGMENT_CAUSES.includes("row-off-board"), "its answer is durable: an unchanged set is not re-asked on the action expiry");
  assert.ok(!START_CAUSES.includes("row-off-board"), "boarding takes on no work");
  const base = { prs: [], readyRows: [] };
  const causes = (state: object) => (decide({ ...base, ...state }) as OrderedCause[]).map((o) => o.cause);
  const old = { ...boardFacts(2068, false), createdMs: Date.now() - 60 * MINUTE_MS };
  assert.deepEqual(causes({ offBoard: [old] }), ["row-off-board"]);
  assert.deepEqual(causes({}), [], "a caller that did not ask emits nothing");
  assert.deepEqual(causes({ offBoard: null }), [], "a caller whose read was refused emits nothing");
  assert.deepEqual(causes({ offBoard: [old], drain: true }), ["row-off-board"], "a drain does not withhold it");
});
