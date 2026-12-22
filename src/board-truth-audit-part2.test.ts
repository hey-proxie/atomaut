/**
 * Split out of `src/board-truth-audit.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import {
  CHILD_QUESTIONS, QUESTIONS, TABLE_ROW, boardTruthAudit, boardTruthTable, postDaysTable,
  readBoardFacts,
} from "./board-truth-audit.ts";
import { boardTruthNow } from "./work-gate/org-health.ts";
import { workGateSource } from "./lib/work-gate-source.ts";
import { forgetActivation } from "./plugins/active.ts";

import {
  BUILD_881, COMMENT_881, DAY, DOCS_881, EPIC_881, GH_LOG, HOME_TRACKER, NOW, ORG_SEATS, SCRATCH,
  SPIKE_881, bare, boardOf1564, childFacts881, edged, epicTracker881, facts, found, held,
  holdAll, outcomesOf881, readEpics881, requestsOf, row, tickRow, tracker, trackersHolding,
  twoTrackers, wire,
} from "./board-truth-audit.test.support.ts";

afterEach(() => forgetActivation());

after(() => rmSync(SCRATCH, { recursive: true, force: true }));

writeFileSync(join(SCRATCH, "gh"), `#!/bin/sh\necho "$@" >> "${GH_LOG}"\nexit 1\n`);

chmodSync(join(SCRATCH, "gh"), 0o755);

process.env.PATH = `${SCRATCH}:${process.env.PATH}`;

test("the tick posts through boardTruthNow once, a failed post never stops the tick, and the gate really passes it", () => {
  holdAll(tracker().world, [tickRow(10, ["ready"]), tickRow(13, [])]);
  const posts: any[] = [];
  const post = (input: any) => { posts.push(input.day); return "posted"; };
  const audit = boardTruthNow({ openRowsRead: [tickRow(10, ["ready"])], waitFacts: { items: {} }, now: Date.parse("2026-10-08T23:30:00Z") }, wire({ post }));
  assert.deepEqual(posts, ["2026-10-09"], "the day is London's: 23:30 UTC on 8 October is already the 9th in BST");
  assert.equal(audit.findings.length, 0);
  const said: any[] = [];
  const failing = boardTruthNow({ openRowsRead: [tickRow(13, [])], waitFacts: null, now: NOW }, wire({ post: () => { throw new Error("HTTP 502\nbody"); }, log: (message: string) => said.push(message) }));
  assert.equal(failing.findings.length, 1, "the audit is returned all the same");
  assert.match(said.join(""), /not posted \(HTTP 502\); the next tick asks again/);
  const gate = workGateSource();
  assert.match(gate, /orgHealthTogether\([^]*repo: repoNow\(\), openRowsRead,/, "a gate that never passed it would leave the signal dead, as #2980's fleet facts did");
});

test("no test above reached a remote: the recording gh was never called", () => {
  assert.equal(existsSync(GH_LOG) ? readFileSync(GH_LOG, "utf8") : "", "");
  assert.throws(() => execFileSync("sh", ["-c", "gh positive-control"], { stdio: "ignore" }), "resolved through PATH by the shell, so the test spawns no `gh` itself");
  assert.match(readFileSync(GH_LOG, "utf8"), /positive-control/, "the control: a call that IS made is logged, so the empty log above was a reading");
});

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
  held(seeded.world, 3449, ["parked", "lane:any"], { body: "lifts once the aged-backlog order is settled", blockedBy: [] });
  const read = readBoardFacts("a/b", { agents: () => [] });
  const open = requestsOf(seeded, "rowsListedIn").find((request) => request.state === "open");
  assert.ok(/(^|,)blockedBy(,|$)/.test(open.fields), `the open rows are asked for blockedBy: ${open.fields}`);
  assert.deepEqual(boardTruthAudit({ ...read, closedRows: [], mergedPrs: [], liveSessions: [], waitFacts: { items: {} } }).findings.filter((f) => f.question === QUESTIONS.PARKED_BARE).map((f) => f.number), [3449],
    "and the edges it came back with are read: a parked row with none is a finding, not an unread question");
});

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

test("A11-499: the audit asks no question that tells a seat to add needs:chairman; #4159's shape is no finding", () => {
  const body = "## Why\n\nBlocked-on: the chairman's session minting a fine-grained token\nNot-before: 2099-01-01T00:00:00Z";
  const audit = boardTruthAudit(facts({ openRows: [edged(4159, ["parked", "lane:any"], { body })] }));
  assert.deepEqual(audit.findings, [], "parked behind a date, so parked-without-condition does not see it, and no other question names the chairman");
  assert.equal((Object.values(QUESTIONS) as string[]).includes("parked-on-the-chairman"), false);
});

test("#881 (1) POSITIVE CONTROL: a SPIKE child and a docs-Region child, each with no ruling line, yield one finding each, on the epic, with the brief for the chairman", () => {
  const found = outcomesOf881(childFacts881([SPIKE_881, DOCS_881]));
  assert.deepEqual(found.map((f) => [f.number, f.field]), [[900, "`Chairman-ruling:` line on #901"], [900, "`Chairman-ruling:` line on #902"]]);
  assert.match(found[0].detail, /closed #901 "SPIKE: does the outcome hold" is a spike with no chairman ruling on it, and epic #900 has all of its children closed/);
  assert.match(found[1].detail, /is a docs row with no chairman ruling/);
  for (const finding of found) {
    assert.equal(finding.route, "product-manager", "the audit does not post to the chairman itself");
    assert.match(finding.detail, /BRIEF for the chairman: epic #900's outcome may have closed by being redefined/);
    assert.match(finding.detail, /What is happening: .*The ask: .*Why only him: /);
  }
  assert.match(boardTruthTable(boardTruthAudit(childFacts881([SPIKE_881])), DAY), /\| #900 \| outcome-closed-by-non-build-row \| `Chairman-ruling:` line on #901 \|/);
});

test("#881 (2a) NEGATIVE CONTROL: a ruling line whose comment DanBeckDev posted reports none, for a spike", () => {
  const ruled = [{ ...SPIKE_881, body: `Chairman-ruling: ${COMMENT_881(901)}` }];
  assert.deepEqual(outcomesOf881(childFacts881(ruled, { [COMMENT_881(901)]: "DanBeckDev" })), []);
});

test("#881 (2b) NEGATIVE CONTROL: a ruling line whose comment DanBeckDev posted reports none, for a docs-Region child", () => {
  const ruled = [{ ...DOCS_881, body: `Chairman-ruling: ${COMMENT_881(902)}\n\n${DOCS_881.body}` }];
  assert.deepEqual(outcomesOf881(childFacts881(ruled, { [COMMENT_881(902)]: "DanBeckDev" })), []);
});

test("#881 (3) NEGATIVE CONTROL: an epic whose children are all build rows reports none", () => {
  assert.deepEqual(outcomesOf881(childFacts881([BUILD_881])), []);
  assert.deepEqual(outcomesOf881(childFacts881([BUILD_881, row(904, [], { title: "Build the rest", state: "CLOSED", body: "Region: atomaut:src/rest.ts" })])), []);
});

test("#881 (4) NEGATIVE CONTROL: a ruling URL not posted by DanBeckDev does not count, nor one that could not be verified", () => {
  const ruled = [{ ...SPIKE_881, body: `Chairman-ruling: ${COMMENT_881(901)}` }];
  assert.deepEqual(outcomesOf881(childFacts881(ruled, { [COMMENT_881(901)]: "someone-else" })).map((f) => f.number), [900], "another login's ruling is a finding");
  assert.deepEqual(outcomesOf881(childFacts881(ruled, { [COMMENT_881(901)]: null })).map((f) => f.number), [900], "a comment that could not be read is a finding");
  const issueUrl = [{ ...SPIKE_881, body: "Chairman-ruling: https://github.com/a/b/issues/901" }];
  assert.deepEqual(outcomesOf881(childFacts881(issueUrl, { "https://github.com/a/b/issues/901": null })).map((f) => f.number), [900], "an issue URL is not a comment's own");
});

test("#881 (5) an epic not asked is not judged, and a failed read is UNREAD, never a clean reading", () => {
  const notAsked = boardTruthAudit(facts({ openRows: [EPIC_881] }));
  assert.deepEqual(notAsked.findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED), []);
  assert.ok(!notAsked.unread.includes(CHILD_QUESTIONS.OUTCOME_CLOSED), "not asked is not unread");
  const failed = boardTruthAudit(facts({ openRows: [EPIC_881], epicChildren: null }));
  assert.ok(failed.unread.includes(CHILD_QUESTIONS.OUTCOME_CLOSED));
  assert.deepEqual(failed.findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED), []);
});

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
  const refused = epicTracker881([]);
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

test("#1564 (1) POSITIVE CONTROL: an all-closed epic in a/b whose children are in a/c is read, and each child is asked of a/c", () => {
  const seeded = epicTracker881([SPIKE_881, DOCS_881], {}, { 901: "a/c", 902: "a/c" });
  const board = boardOf1564();
  assert.ok(board.epicChildren !== null, "a child in another repository is read, not UNREAD");
  assert.deepEqual(board.epicChildren?.byEpic[900].map((c) => c.number), [901, 902]);
  assert.deepEqual(seeded.scopes.filter((scope) => scope === "a/c"), ["a/c", "a/c"], "each child is asked of its own repository");
  const audit = boardTruthAudit(board);
  assert.deepEqual(audit.findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED).map((f) => f.field), ["`Chairman-ruling:` line on #901", "`Chairman-ruling:` line on #902"]);
  assert.ok(!audit.unread.some((u) => u.startsWith(CHILD_QUESTIONS.OUTCOME_CLOSED)), "the question is asked, so it is not unread");
});

test("#1564 (2) NEGATIVE CONTROL: a child whose read is refused still leaves the epic UNREAD, and the question names that child", () => {
  epicTracker881([SPIKE_881, DOCS_881], {}, { 901: "a/c", 902: "a/c" }, [902]);
  const board = boardOf1564();
  assert.equal(board.epicChildren, null);
  assert.equal(board.epicChildrenWhy, "a child of #900, a/c#902, was not returned by the ticket port");
  const audit = boardTruthAudit(board);
  assert.ok(audit.unread.includes(`${CHILD_QUESTIONS.OUTCOME_CLOSED} (a child of #900, a/c#902, was not returned by the ticket port)`), audit.unread.join(" | "));
  assert.deepEqual(audit.findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED), [], "a refused read is never a clean reading");
  assert.match(boardTruthTable(audit, DAY), /NOT READ, so not counted as agreeing: outcome-closed-by-non-build-row \(a child of #900, a\/c#902, was not returned by the ticket port\)/);
});

test("#1564 (3) NEGATIVE CONTROL: children all in the epic's own repository are read as before, and nothing is named", () => {
  const seeded = epicTracker881([SPIKE_881, DOCS_881]);
  const board = boardOf1564();
  assert.deepEqual(board.epicChildren?.byEpic[900].map((c) => c.number), [901, 902]);
  assert.equal(board.epicChildrenWhy, undefined);
  assert.ok(seeded.scopes.every((scope) => scope === "a/b"), "a child in a/b is asked of a/b");
});
