import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QUESTIONS, boardTruthAudit, boardTruthTable, readBoardFacts } from "../board/board-truth-audit.ts";
import { forgetActivation } from "../plugins/active.ts";
import { DAY, edged, facts, found, held, requestsOf, row, tracker } from "./board-truth.test.support.ts";

afterEach(() => forgetActivation());

const bare = (over: any) => found({ openRows: [edged(3449, ["parked"], over)] }, QUESTIONS.PARKED_BARE);

test("(1) a parked row with no condition of any kind is a finding owned by product-manager: the positive control for every emptiness below", () => {
  const audit = boardTruthAudit(facts({ openRows: [edged(3449, ["parked", "lane:any"], { body: "lifts once the aged-backlog order is settled" })] }));
  const [one, ...rest] = audit.findings.filter((f) => f.question === QUESTIONS.PARKED_BARE);
  assert.deepEqual(rest, []);
  assert.equal(one.number, 3449);
  assert.equal(one.route, "product-manager");
  assert.doesNotMatch(one.detail, /needs:chairman/, "A11-499: the finding asks for a condition, never for the chairman's label");
  assert.deepEqual(audit.unread, [], "the edges were read, so the question is a reading");
  assert.match(boardTruthTable(audit, DAY), /\| #3449 \| parked-without-condition \|.*\| product-manager \|/);
});

test("(2) a Not-before line, a Waiting-for line, an open blockedBy edge and an answer:<session> label are each a condition, so none is a finding", () => {
  assert.deepEqual(bare({ body: "Not-before: 2099-01-01" }), []);
  assert.deepEqual(bare({ body: "Not-before: 2099-01-01T09:00:00Z" }), []);
  assert.deepEqual(bare({ body: "Waiting-for: closed #50" }), []);
  assert.deepEqual(bare({ body: "Waiting-for: soon" }), [], "a Waiting-for outside the grammar is wait-without-reason's defect, not this one's");
  assert.deepEqual(bare({ blockedBy: { nodes: [{ number: 50, state: "OPEN" }] } }), []);
  assert.deepEqual(found({ openRows: [edged(3449, ["parked", "answer:product-manager"])] }, QUESTIONS.PARKED_BARE), []);
  assert.deepEqual(bare({ blockedBy: { nodes: [{ number: 50, state: "CLOSED" }] } }), [3449], "a CLOSED blocker is a condition that has cleared, so the row is bare again");
  assert.deepEqual(bare({ body: "see Not-before: later" }), [3449], "prose is not the field");
});

test("(3) a parked row carrying needs:chairman is not a finding; the same row without it is", () => {
  assert.deepEqual(found({ openRows: [edged(3449, ["parked", "needs:chairman"])] }, QUESTIONS.PARKED_BARE), []);
  assert.deepEqual(found({ openRows: [edged(3449, ["parked"])] }, QUESTIONS.PARKED_BARE), [3449]);
});

test("(4) a backlog row, a ready row and a claimed row with no condition are not findings: the rule is about parked", () => {
  for (const state of ["backlog", "ready", "in-progress"]) assert.deepEqual(found({ openRows: [edged(7, [state])] }, QUESTIONS.PARKED_BARE), [], state);
});

test("(5) a parked row read without its blockedBy edges is UNREAD, never agreeing, and the table says so", () => {
  const audit = boardTruthAudit(facts({ openRows: [row(3449, ["parked"])] }));
  assert.deepEqual(audit.findings.filter((f) => f.question === QUESTIONS.PARKED_BARE), [], "it cannot call a row condition-less without its edges");
  assert.deepEqual(audit.unread, [QUESTIONS.PARKED_BARE]);
  const table = boardTruthTable(audit, DAY);
  assert.match(table, /NOT READ, so not counted as agreeing: parked-without-condition/);
  assert.doesNotMatch(table, /0 disagree\*\*$/m, "never the bare count a clean board prints");
  const decided = boardTruthAudit(facts({ openRows: [row(3449, ["parked"], { body: "Waiting-for: closed #50" }), row(7, ["ready"])] }));
  assert.deepEqual(decided.unread, [], "a row whose body already carries a condition needs no edge read, so the question is read");
});

test("the standalone read asks for blockedBy, so the seventh question is read there too", () => {
  const seeded = tracker("a/b");
  held({ world: seeded.world, number: 3449, labels: ["parked", "lane:any"], over: { body: "lifts once the aged-backlog order is settled", blockedBy: [] } });
  const read = readBoardFacts("a/b", { agents: () => [] });
  const open = requestsOf(seeded, "rowsListedIn").find((request) => request.state === "open");
  assert.ok(/(^|,)blockedBy(,|$)/.test(open.fields), `the open rows are asked for blockedBy: ${open.fields}`);
  assert.deepEqual(boardTruthAudit({ ...read, closedRows: [], mergedPrs: [], liveSessions: [], waitFacts: { items: {} } }).findings.filter((f) => f.question === QUESTIONS.PARKED_BARE).map((f) => f.number), [3449],
    "and the edges it came back with are read: a parked row with none is a finding, not an unread question");
});
