import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QUESTIONS, TABLE_ROW, boardTruthAudit, boardTruthTable, postDaysTable, readBoardFacts } from "../board/board-truth-audit.ts";
import { forgetActivation } from "../plugins/active.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { DAY, HOME_TRACKER, NOW, ORG_SEATS, type Tracker, facts, row, tracker } from "./board-truth.test.support.ts";

afterEach(() => forgetActivation());

const ORG_TRACKER = { key: "agent-org", repo: "a/org", codeRepo: "a/org-code" };

const twoTrackers = (rowsOf: Record<string, any[]>, refuse = ([] as string[])) => {
  trackersHolding(rowsOf, refuse);
  return readBoardFacts("a/home", { agents: () => ORG_SEATS, now: NOW, trackers: [HOME_TRACKER, ORG_TRACKER], openRows: rowsOf["a/home"] ?? [], waitFacts: { items: {} } });
};


/**
 * The fake code host with each tracker's open rows: the home tracker's are the world's, another's are held in its repository.
 *
 * @param rowsOf maps a repository to its open rows
 * @param refuse the repositories whose every read is refused
 */
function trackersHolding(rowsOf: Record<string, any[]>, refuse: string[] = []): Tracker {
  const seeded = tracker("a/home");
  for (const [repository, rows] of Object.entries(rowsOf)) seedRepository(seeded, repository, rows);
  for (const repository of refuse) seeded.world.reports.board.refusals.set(repository, new Error(`HTTP 502 from ${repository}`));
  return seeded;
}

/**
 * Seeds one repository's open rows: the home repository's are the world's rows, another's are held as foreign rows.
 * @param seeded the tracker whose world is seeded
 * @param repository the repository the rows are open in
 * @param rows the open rows
 */
function seedRepository(seeded: Tracker, repository: string, rows: any[]): void {
  for (const listed of rows) {
    const made = fakeRow(seeded.world, listed.number, { title: listed.title, body: listed.body, labels: listed.labels, state: listed.state, createdAt: "2026-10-01T00:00:00Z" });
    if (repository === "a/home") seeded.world.rows.set(listed.number, made); else seeded.world.foreignRows.set(`${repository}#${listed.number}`, made);
  }
}
test("#4080 CONTROL: with ONE declared tracker the table is the one it always printed (a recorded snapshot), and no other tracker is asked", () => {
  const audit = boardTruthAudit(facts({ openRows: [row(10, ["ready"], { body: "the work" }), row(13, []), row(12, ["parked"], { body: "Waiting-for: closed #50" })],
    closedRows: [row(50, [], { state: "CLOSED", stateReason: "COMPLETED" })], mergedPrs: [{ number: 900, body: "Closes #10" }],
    waitFacts: { items: { "#50": { state: "closed", labels: [], resolvedAt: NOW, changedAt: NOW } } } }));
  assert.equal(boardTruthTable(audit, DAY), "### Board against reality, 2026-10-08\n\n**3 disagree**\n\n| row | question | field to fix | what disagrees | to |\n|---|---|---|---|---|\n"
    + "| #10 | closing-pr-merged | state (open) | merged PR #900 says `Closes #10` | product-manager |\n"
    + "| #12 | wait-already-true | `Waiting-for: closed #50` line | the condition is already true, so the row waits on nothing | product-manager |\n"
    + "| #13 | state-label | labels | carries none of ready, in-progress, backlog, parked, epic, blocked | product-manager |");
  const seeded = trackersHolding({ "a/home": [row(10, ["ready"])], "a/org": [row(7, [])] });
  readBoardFacts("a/home", { agents: () => [], trackers: [HOME_TRACKER] });
  assert.deepEqual([...new Set(seeded.calls.map((call) => call.request.repo ?? call.request.scope))], ["a/home"]);
});

test("#4080: a row that exists ONLY in the second tracker is audited, and the table names it `agent-org#7`", () => {
  const audit = boardTruthAudit(twoTrackers({ "a/home": [row(10, ["ready"])], "a/org": [row(7, [])] }));
  assert.deepEqual(audit.findings.map((f) => [f.key ?? "", f.number, f.question]), [["agent-org", 7, QUESTIONS.STATE_LABEL]]);
  const table = boardTruthTable(audit, DAY);
  assert.match(table, /\*\*1 disagree\*\*/);
  assert.match(table, /^\| agent-org#7 \| state-label \|/m);
});

test("#4080: the same number in both trackers stays TWO rows, `#7` and `agent-org#7`", () => {
  const audit = boardTruthAudit(twoTrackers({ "a/home": [row(7, [])], "a/org": [row(7, [])] }));
  const table = boardTruthTable(audit, DAY);
  assert.match(table, /^\| #7 \| state-label \|/m);
  assert.match(table, /^\| agent-org#7 \| state-label \|/m);
  assert.equal(audit.findings.length, 2);
});

test("#4080: a read that fails on the second tracker NAMES that tracker as unread and the first tracker's rows are still reported", () => {
  const audit = boardTruthAudit(twoTrackers({ "a/home": [row(13, [])], "a/org": [row(7, [])] }, ["a/org"]));
  assert.deepEqual(audit.findings.map((f) => [f.key ?? "", f.number]), [["", 13]]);
  assert.deepEqual(audit.unread, ["agent-org: the open rows (HTTP 502 from a/org)"]);
  assert.match(boardTruthTable(audit, DAY), /NOT READ, so not counted as agreeing: agent-org: the open rows/);
});

test("#4080: the wait facts are the gate's, read for the first tracker only, so the second is NOT ASKED -- said in the table, and it does not stop the day's table being posted", () => {
  const audit = boardTruthAudit(twoTrackers({ "a/home": [], "a/org": [row(7, ["ready"])] }));
  assert.deepEqual(audit.unread, []);
  assert.deepEqual(audit.notAsked, ["agent-org: wait-already-true"]);
  assert.match(boardTruthTable(audit, DAY), /\*\*0 disagree\*\* -- NOT ASKED: agent-org: wait-already-true/);
  const record = trackersHolding({ "a/home": [row(Number(TABLE_ROW), ["meta"])] });
  assert.equal(postDaysTable({ audit, day: DAY, repo: "a/home" }), "posted");
  assert.equal(record.world.rows.get(Number(TABLE_ROW))!.comments.length, 1);
});
