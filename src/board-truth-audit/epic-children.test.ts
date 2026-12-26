import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { CHILD_QUESTIONS, boardTruthAudit, boardTruthTable, type Finding, readBoardFacts } from "../board/board-truth-audit.ts";
import { forgetActivation } from "../plugins/active.ts";
import type { EpicTrackerOptions } from "./epic-children.types.ts";
import { DAY, HOME_TRACKER, NOW, ORG_SEATS, facts, held, requestsOf, row, tracker } from "./board-truth.test.support.ts";

afterEach(() => forgetActivation());

function assertBriefForChairman(finding: Finding): void {
  assert.equal(finding.route, "product-manager", "the audit does not post to the chairman itself");
  assert.match(finding.detail, /BRIEF for the chairman: epic #900's outcome may have closed by being redefined/);
  assert.match(finding.detail, /What is happening: .*The ask: .*Why only him: /);
}

const EPIC_881 = row(900, ["epic", "out-of-release", "lane:any"], { subIssuesSummary: { total: 3, completed: 3 } });

const SPIKE_881 = row(901, [], { title: "SPIKE: does the outcome hold", state: "CLOSED", body: "" });

const DOCS_881 = row(902, [], { title: "Write the outcome down", state: "CLOSED", body: "## Region\n\n```\natomaut:docs/outcome.md\n```" });

const BUILD_881 = row(903, [], { title: "Build the outcome", state: "CLOSED", body: "## Region\n\n```\natomaut:src/outcome.ts\n```" });

const COMMENT_881 = (id: number) => `https://github.com/a/b/issues/${id}#issuecomment-${id * 10}`;

/**
 * The facts the question is asked on: one open epic whose children are `children`, with `rulings` as the reader answered them.
 *
 * @param children the epic's child rows
 * @param rulings the author of each ruling comment, keyed by its URL, or `null` when it could not be read
 */
const childFacts881 = (children: any[], rulings: Record<string, string | null> = {}) =>
  facts({ openRows: [EPIC_881], epicChildren: { byEpic: { [EPIC_881.number]: children }, rulings } });

const outcomesOf881 = (over: Partial<import("../board/board-truth-audit.ts").BoardFacts>) => boardTruthAudit(facts(over)).findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED);

/**
 * The numbers of the findings an epic's children and rulings yield.
 * @param children the epic's child rows
 * @param rulings the author of each ruling comment, keyed by its URL
 */
const numbersOf = (children: any[], rulings: Record<string, string | null>) => outcomesOf881(childFacts881(children, rulings)).map((f) => f.number);

test("#881 (1) POSITIVE CONTROL: a SPIKE child and a docs-Region child, each with no ruling line, yield one finding each, on the epic, with the brief for the chairman", () => {
  const found = outcomesOf881(childFacts881([SPIKE_881, DOCS_881]));
  assert.deepEqual(found.map((f) => [f.number, f.field]), [[900, "`Chairman-ruling:` line on #901"], [900, "`Chairman-ruling:` line on #902"]]);
  assert.match(found[0].detail, /closed #901 "SPIKE: does the outcome hold" is a spike with no chairman ruling on it, and epic #900 has all of its children closed/);
  assert.match(found[1].detail, /is a docs row with no chairman ruling/);
  for (const finding of found) {
    assertBriefForChairman(finding);
  }
  const table = boardTruthTable(boardTruthAudit(childFacts881([SPIKE_881])), DAY);
  assert.match(table, /\| #900 \| outcome-closed-by-non-build-row \| `Chairman-ruling:` line on #901 \|/);
});

test("#881 (2a) NEGATIVE CONTROL: a ruling line whose comment DanBeckDev posted reports none, for a spike", () => {
  const ruled = [{ ...SPIKE_881, body: `Chairman-ruling: ${COMMENT_881(901)}` }];
  const rulings = { [COMMENT_881(901)]: "DanBeckDev" };
  assert.deepEqual(outcomesOf881(childFacts881(ruled, rulings)), []);
});

test("#881 (2b) NEGATIVE CONTROL: a ruling line whose comment DanBeckDev posted reports none, for a docs-Region child", () => {
  const ruled = [{ ...DOCS_881, body: `Chairman-ruling: ${COMMENT_881(902)}\n\n${DOCS_881.body}` }];
  const rulings = { [COMMENT_881(902)]: "DanBeckDev" };
  assert.deepEqual(outcomesOf881(childFacts881(ruled, rulings)), []);
});

test("#881 (3) NEGATIVE CONTROL: an epic whose children are all build rows reports none", () => {
  assert.deepEqual(outcomesOf881(childFacts881([BUILD_881])), []);
  const withRest = [BUILD_881, row(904, [], { title: "Build the rest", state: "CLOSED", body: "Region: atomaut:src/rest.ts" })];
  assert.deepEqual(outcomesOf881(childFacts881(withRest)), []);
});

test("#881 (4) NEGATIVE CONTROL: a ruling URL not posted by DanBeckDev does not count, nor one that could not be verified", () => {
  const ruled = [{ ...SPIKE_881, body: `Chairman-ruling: ${COMMENT_881(901)}` }];
  assert.deepEqual(numbersOf(ruled, { [COMMENT_881(901)]: "someone-else" }), [900], "another login's ruling is a finding");
  assert.deepEqual(numbersOf(ruled, { [COMMENT_881(901)]: null }), [900], "a comment that could not be read is a finding");
  const issueUrl = [{ ...SPIKE_881, body: "Chairman-ruling: https://github.com/a/b/issues/901" }];
  assert.deepEqual(numbersOf(issueUrl, { "https://github.com/a/b/issues/901": null }), [900], "an issue URL is not a comment's own");
});

test("#881 (5) an epic not asked is not judged, and a failed read is UNREAD, never a clean reading", () => {
  const notAsked = boardTruthAudit(facts({ openRows: [EPIC_881] }));
  assert.deepEqual(notAsked.findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED), []);
  assert.ok(!notAsked.unread.includes(CHILD_QUESTIONS.OUTCOME_CLOSED), "not asked is not unread");
  const failed = boardTruthAudit(facts({ openRows: [EPIC_881], epicChildren: null }));
  assert.ok(failed.unread.includes(CHILD_QUESTIONS.OUTCOME_CLOSED));
  assert.deepEqual(failed.findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED), []);
});

const readEpics881 = (children: any[], authors: Record<string, string> = {}, openRows: any[] = [EPIC_881]) => {
  const seeded = epicTracker881({ children, authors });
  return { seeded, epicChildren: readBoardFacts("a/b", { agents: () => ORG_SEATS, now: NOW, trackers: [HOME_TRACKER], openRows, waitFacts: { items: {} } }).epicChildren };
};

/**
 * The fake code host with EPIC_881 and its children held as rows.
 * The fake's ticket port holds no sub-issues of its own, so the children are added to the items it reads, and it records the repositories it is asked for: a child read through the port of another repository is not found, as the real port's is not.
 *
 * @param options the epic, its child rows, and what the port is told about each of them
 * @param options.children the epic's child rows
 * @param options.authors maps a comment's id to its login
 * @param options.scopeOf the repository each child is in, by number; `a/b` when none is given
 * @param options.refused the children the port answers `null` for
 */
function epicTracker881(options: EpicTrackerOptions) {
  const { children, authors = {}, scopeOf = {}, refused = [] } = options;
  const seeded = tracker("a/b");
  held({ world: seeded.world, number: EPIC_881.number, labels: ["epic", "out-of-release", "lane:any"], over: { title: EPIC_881.title, body: EPIC_881.body } });
  for (const child of children) held({ world: seeded.world, number: child.number, labels: [], over: { title: child.title, body: child.body, state: "CLOSED", closedAt: "2026-10-07T00:00:00Z" } });
  for (const [id, login] of Object.entries(authors)) {
    const home = seeded.world.rows.get(Number(id) / 10) ?? seeded.world.rows.get(EPIC_881.number)!;
    home.comments.push({ id: Number(id), body: "the ruling", createdAt: "2026-10-07T00:00:00Z", author: login });
  }
  const scopes: string[] = [];
  const adapter = seeded.host.rows!.ticketAdapter;
  seeded.host.rows!.ticketAdapter = (request) => {
    scopes.push(request.scope);
    const base = adapter(request);
    return { ...base, readItem(ref) {
      if (refused.includes(ref.id)) return null;
      const item = base.readItem(ref);
      if (item === null || ref.id !== EPIC_881.number) return item;
      return { ...item, relations: { ...item.relations, children: children.map((c) => ({ tracker: "github" as const, scope: scopeOf[c.number] ?? "a/b", id: c.number })) } };
    } };
  };
  return { ...seeded, scopes };
}

test("#881 (6) the reader: a ruling is verified by its comment's author, and a build row's ruling line is never read", () => {
  const buildRuled = { ...BUILD_881, body: `Chairman-ruling: ${COMMENT_881(903)}\n\n${BUILD_881.body}` };
  const { seeded, epicChildren } = readEpics881([{ ...SPIKE_881, body: `Chairman-ruling: ${COMMENT_881(901)}` }, DOCS_881, buildRuled], { "9010": "DanBeckDev" });
  assert.deepEqual(epicChildren?.byEpic[900].map((c) => c.number), [901, 902, 903]);
  assert.deepEqual(epicChildren?.rulings, { [COMMENT_881(901)]: "DanBeckDev" });
  assert.deepEqual(requestsOf(seeded, "commentAuthorOf").map(({ repo, id }) => [repo, id]), [["a/b", "9010"]], "the one comment a non-build child names is asked, and the build row's is not");
  assert.deepEqual(outcomesOf881(childFacts881(epicChildren?.byEpic[900] ?? [], epicChildren?.rulings ?? {})).map((f) => f.field), ["`Chairman-ruling:` line on #902"]);
});

test("#881 (7) the reader asks only an all-closed open epic, and a refused or cut-short read is null (UNREAD), never an empty list", () => {
  const open = readEpics881([], {}, [row(905, ["epic"], { subIssuesSummary: { total: 3, completed: 2 } })]);
  assert.deepEqual(open.epicChildren, { byEpic: {}, rulings: {} });
  assert.deepEqual(open.seeded.calls.filter((c) => c.op === "ticketAdapter").map((c) => c.request.scope), ["a/b"], "an epic with an open child is not read: only the port is made");
  const refused = epicTracker881({ children: [] });
  const readItem = refused.host.rows!.ticketAdapter;
  refused.host.rows!.ticketAdapter = (request) => ({ ...readItem(request), readItem() { throw new Error("HTTP 502"); } });
  assert.equal(readBoardFacts("a/b", { agents: () => ORG_SEATS, now: NOW, trackers: [HOME_TRACKER], openRows: [EPIC_881], waitFacts: { items: {} } }).epicChildren, null);
  const fifty = Array.from({ length: 50 }, (_, i) => row(1000 + i, [], { title: "Build the rest", state: "CLOSED", body: "" }));
  assert.equal(readEpics881(fifty).epicChildren, null, "a list of exactly the port's cap may be cut short, so it is UNREAD");
  assert.notEqual(readEpics881(fifty.slice(0, 49)).epicChildren, null, "one fewer than the cap is a whole list");
  const ruledSpike = { ...SPIKE_881, body: `Chairman-ruling: ${COMMENT_881(901)}` };
  assert.equal(readEpics881([ruledSpike]).epicChildren, null, "a ruling that cannot be read (its comment is nowhere) is UNREAD too");
  assert.notEqual(readEpics881([ruledSpike], { "9010": "DanBeckDev" }).epicChildren, null, "CONTROL: the same child with its comment readable is read");
});

const boardOf1564 = () => readBoardFacts("a/b", { agents: () => ORG_SEATS, now: NOW, trackers: [HOME_TRACKER], openRows: [EPIC_881], waitFacts: { items: {} } });

test("#1564 (1) POSITIVE CONTROL: an all-closed epic in a/b whose children are in a/c is read, and each child is asked of a/c", () => {
  const seeded = epicTracker881({ children: [SPIKE_881, DOCS_881], scopeOf: { 901: "a/c", 902: "a/c" } });
  const board = boardOf1564();
  assert.ok(board.epicChildren !== null, "a child in another repository is read, not UNREAD");
  assert.deepEqual(board.epicChildren?.byEpic[900].map((c) => c.number), [901, 902]);
  assert.deepEqual(seeded.scopes.filter((scope) => scope === "a/c"), ["a/c", "a/c"], "each child is asked of its own repository");
  const audit = boardTruthAudit(board);
  assert.deepEqual(audit.findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED).map((f) => f.field), ["`Chairman-ruling:` line on #901", "`Chairman-ruling:` line on #902"]);
  assert.ok(audit.unread.every((u) => !u.startsWith(CHILD_QUESTIONS.OUTCOME_CLOSED)), "the question is asked, so it is not unread");
});

test("#1564 (2) NEGATIVE CONTROL: a child whose read is refused still leaves the epic UNREAD, and the question names that child", () => {
  epicTracker881({ children: [SPIKE_881, DOCS_881], scopeOf: { 901: "a/c", 902: "a/c" }, refused: [902] });
  const board = boardOf1564();
  assert.equal(board.epicChildren, null);
  assert.equal(board.epicChildrenWhy, "a child of #900, a/c#902, was not returned by the ticket port");
  const audit = boardTruthAudit(board);
  assert.ok(audit.unread.includes(`${CHILD_QUESTIONS.OUTCOME_CLOSED} (a child of #900, a/c#902, was not returned by the ticket port)`), audit.unread.join(" | "));
  assert.deepEqual(audit.findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED), [], "a refused read is never a clean reading");
  assert.match(boardTruthTable(audit, DAY), /NOT READ, so not counted as agreeing: outcome-closed-by-non-build-row \(a child of #900, a\/c#902, was not returned by the ticket port\)/);
});

test("#1564 (3) NEGATIVE CONTROL: children all in the epic's own repository are read as before, and nothing is named", () => {
  const seeded = epicTracker881({ children: [SPIKE_881, DOCS_881] });
  const board = boardOf1564();
  assert.deepEqual(board.epicChildren?.byEpic[900].map((c) => c.number), [901, 902]);
  assert.equal(board.epicChildrenWhy, undefined);
  assert.ok(seeded.scopes.every((scope) => scope === "a/b"), "a child in a/b is asked of a/b");
});
