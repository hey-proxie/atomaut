import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QUESTIONS, TABLE_ROW, boardTruthAudit, postDaysTable } from "../board/board-truth-audit.ts";
import { orgHealthReadings } from "../org-health/fleet-build-readings.ts";
import { SIGNALS } from "../org-health/thresholds.ts";
import { boardRowsOf, boardTruthFact, boardTruthNow, orgHealthNow } from "../work-gate/org-health.ts";
import { workGateSource } from "../lib/source-reading/work-gate-source.ts";
import { forgetActivation } from "../plugins/active.ts";
import { DAY, NOW, claimRecord, facts, held, holdAll, requestsOf, row, tracker } from "./board-truth.test.support.ts";

afterEach(() => forgetActivation());

const SCRATCH = mkdtempSync(join(tmpdir(), "board-truth-tick-"));

after(() => rmSync(SCRATCH, { recursive: true, force: true }));

/** Any call the tick makes through `gh`, whatever seam makes it, is logged here: the recording `gh` is first on PATH and fails every call. */
const GH_LOG = join(SCRATCH, "gh-calls.log");

writeFileSync(join(SCRATCH, "gh"), `#!/bin/sh\necho "$@" >> "${GH_LOG}"\nexit 1\n`);

chmodSync(join(SCRATCH, "gh"), 0o755);

process.env.PATH = `${SCRATCH}:${process.env.PATH}`;

/**
 * The whole tick, every read a seam: nothing here reaches GitHub, herdr or the fleet.
 *
 * @param openRowsRead the open rows the tick reads, or `null` when that read is refused
 * @param io the seams that replace the tick's default reads
 */
function tick(openRowsRead: any[] | null, io: Record<string, any> = {}) {
  const decideArguments = { prs: [], required: [], readyRows: [], prFiles: new Map(), rowBranches: [], openRows: openRowsRead ?? [], primaryDrift: null, claimRefusals: [] };
  const waits = { facts: { items: {} }, stale: [], bare: [], manual: [], umbrella: [] };
  return orgHealthNow(({ prsRead: [], readyRead: [], openRowsRead, decideArgs: decideArguments, decided: [] } as any), ({ now: NOW, lastMergedAt: () => NOW,
    readCaptures: () => undefined, readLabJobs: () => [], log: () => {}, teamAccess: () => undefined, readWaits: () => waits,
    readHolderAgents: () => null, ...io } as any));
}

const boardTruthOrders = (orders: any[]) => orders.filter((o) => o.subject === SIGNALS.BOARD_TRUTH);

const wire = (over: any = {}) => ({ repo: "a/b", agents: () => [{ label: "ceo", status: "idle" }, { label: "orchestrator", status: "idle" }, { label: "worker-11", status: "working" }], post: () => "posted", log: () => {}, ...over });

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

const real = () => ({ readBoardTruth: (input: any) => boardTruthNow(input, wire()) });

const readings = (rows: any, io: any) => orgHealthReadings(({ now: NOW, lastMergedAt: NOW, work: null, redPrs: [], refusals: [], drift: null, since: null,
  ...boardTruthFact({ openRowsRead: rows, waitFacts: null, now: NOW }, io) } as any)).find((r) => r.signal === SIGNALS.BOARD_TRUTH);

const wiredAudit = (input: any) => boardTruthNow(input, wire());

/**
 * The tick's row as `readOpenRows` returns it: labels are objects, and there is no `state` and no `comments`.
 *
 * @param number the row's number
 * @param labels the label names, which become objects
 * @param more fields that override the defaults
 */
const tickRow = (number: number, labels: string[], more: Record<string, any> = {}) => ({ number, title: `row ${number}`, body: "", labels: labels.map((name) => ({ name })), ...more });

test("tick: rows that disagree pass a boardTruth that trips, rows that agree pass one that is clear, a refused open-row read is unknown, and a caller that does not ask gets none", () => {
  holdAll(tracker().world, [tickRow(13, ["lane:any"]), tickRow(10, ["ready"])]);
  const trips = boardTruthOrders(tick([tickRow(13, ["lane:any"])], real()));
  assert.deepEqual(trips.map((o) => o.session).toSorted(compareCodeUnits), ["ceo", "product-manager"]);
  assert.match(trips[0].prompt, /#13/);
  const agreeing = boardTruthOrders(tick([tickRow(10, ["ready"])], real()));
  assert.deepEqual(agreeing, [], "an agreeing board raises nothing");
  assert.equal(readings([tickRow(13, ["lane:any"])], wiredAudit)?.status, "tripped");
  assert.equal(readings([tickRow(10, ["ready"])], (input: any) => boardTruthNow({ ...input, waitFacts: { items: {} } }, wire()))?.status, "clear");
  assert.equal(readings(null, () => { throw new Error("a refused read is not read"); })?.status, "unknown");
  assert.equal(readings([tickRow(13, ["lane:any"])], () => undefined), undefined, "OMITTED when the caller does not ask");
  assert.equal(tick([tickRow(13, ["lane:any"])]).some((r) => r.signal === SIGNALS.BOARD_TRUTH), false, "the seam's default asks for nothing");
});

test("tick: the wait facts the gate built are PASSED, so wait-already-true is read and a wait already true is found", () => {
  const parked = tickRow(12, ["parked"], { body: "Waiting-for: closed #50" });
  holdAll(tracker().world, [parked]);
  const viaTick = (state: string) => boardTruthOrders(tick([parked], { readBoardTruth: (input: any) => boardTruthNow(input, wire()),
    readWaits: () => ({ facts: { items: { "#50": { state, labels: [] } } }, stale: [], bare: [], manual: [], umbrella: [] }) }));
  assert.match(viaTick("closed")[0].prompt, /#12 \| wait-already-true/, "the facts the tick's own wait pass built reach the audit");
  assert.deepEqual(viaTick("open"), [], "the twin: the wait is still true of the world");
  const passed = (waitFacts: any) => boardTruthNow({ openRowsRead: [parked], waitFacts, now: NOW }, wire());
  assert.ok(passed(null).unread.includes(QUESTIONS.WAIT_TRUE));
  const closed = passed({ items: { "#50": { state: "closed", labels: [] } } });
  assert.ok(!closed.unread.includes(QUESTIONS.WAIT_TRUE));
  assert.deepEqual(closed.findings.filter((f) => f.question === QUESTIONS.WAIT_TRUE).map((f) => f.number), [12]);
  const open = passed({ items: { "#50": { state: "open", labels: [] } } });
  assert.deepEqual(open.findings.filter((f) => f.question === QUESTIONS.WAIT_TRUE), [], "the twin: the wait is still true of the world");
});

test("tick: the open rows are the tick's own (no second open-list read), and a claimed row is judged only when its comments came with the page", () => {
  const seeded = tracker("a/b");
  holdAll(seeded.world, [tickRow(10, ["ready"])]);
  boardTruthNow({ openRowsRead: [tickRow(10, ["ready"])], waitFacts: null, now: NOW }, wire());
  const lists = [...requestsOf(seeded, "rowsListedIn"), ...requestsOf(seeded, "pullsListedIn")].filter((request) => request.repo === "a/b");
  assert.equal(requestsOf(seeded, "roadmapFactsOf").filter((request) => request.repo === "a/b").length, 1, "and ONE aliased `Roadmap` read for the 10 rows, not a request per row");
  assert.deepEqual(requestsOf(seeded, "roadmapFactsOf")[0].numbers, [10]);
  assert.ok(lists.length > 0 && lists.every((request) => ["closed", "merged"].includes(request.state)), JSON.stringify(lists));
  const closedRead = lists.find((request) => request.state === "closed");
  assert.ok(closedRead && !/body/.test(closedRead.fields), "the closed rows ask for no body");
  const claimed = tickRow(11, ["in-progress", "session:worker-99"]);
  const judged = (page: any) => boardTruthNow({ openRowsRead: [claimed], claimedComments: page, waitFacts: null, now: NOW }, wire());
  assert.deepEqual(judged([{ number: 11, comments: [claimRecord(11, 600)] }]).findings.map((f) => f.number), [11], "a stale record and no live holder is found");
  assert.deepEqual(judged([{ number: 11, comments: [claimRecord(11, 5)] }]).findings, [], "the twin: a fresh record keeps the claim");
  assert.deepEqual(judged(null).findings, [], "no comments page is not a dead claim");
  assert.ok(judged(null).unread.includes(QUESTIONS.NO_CLAIMANT), "and it says it did not read");
  assert.equal(boardRowsOf([claimed], [{ number: 11, comments: [claimRecord(11, 5)] }]).commentsComplete, true);
  assert.equal(boardRowsOf([claimed], []).commentsComplete, false);
  assert.equal(boardRowsOf([tickRow(10, ["ready"])]).commentsComplete, true, "no claimed row needs no page");
});

test("the poster: a table is posted once per edition day -- count first, `0 disagree` stated -- and a second tick, a restart or a second host posts nothing", () => {
  const seeded = tracker("a/b");
  held({ world: seeded.world, number: Number(TABLE_ROW), labels: ["meta"] });
  const record = () => seeded.world.rows.get(Number(TABLE_ROW))!.comments;
  const clear = boardTruthAudit(facts({ openRows: [row(10, ["ready"])] }));
  assert.equal(postDaysTable({ audit: clear, day: DAY, repo: "a/b" }), "posted");
  assert.equal(record().length, 1);
  assert.match(record()[0].body, /^### Board against reality, 2026-10-08\n\n\*\*0 disagree\*\*/);
  assert.deepEqual(requestsOf(seeded, "commentOnIssue").map((request) => [request.repo, request.issue]), [["a/b", TABLE_ROW]], "posted on the record row of the tracker");
  assert.equal(postDaysTable({ audit: clear, day: DAY, repo: "a/b" }), "already-posted");
  assert.equal(record().length, 1, "the second tick of the day posts nothing");
  assert.equal(postDaysTable({ audit: clear, day: "2026-10-09", repo: "a/b" }), "posted");
  assert.equal(record().length, 2, "the twin: the next edition day is a new table");
});

test("the poster asks the record by the day's own heading, and posts nothing it could not decide on", () => {
  const seeded = tracker("a/b");
  held({ world: seeded.world, number: Number(TABLE_ROW), labels: ["meta"] });
  postDaysTable({ audit: boardTruthAudit(facts({})), day: DAY, repo: "a/b" });
  assert.deepEqual(requestsOf(seeded, "headedCommentIdsText").map(({ repo, row: asked, since, heading }) => ({ repo, row: asked, since, heading })),
    [{ repo: "a/b", row: TABLE_ROW, since: "2026-10-07T00:00:00Z", heading: "### Board against reality, 2026-10-08" }], "one page of the record from the day before, by the day's heading");
  const quiet = tracker("a/b");
  assert.equal(postDaysTable({ audit: null, day: DAY, repo: "a/b" }), "no-audit");
  const unreadAudit = boardTruthAudit(facts({ closedRows: null }));
  assert.equal(postDaysTable({ audit: unreadAudit, day: DAY, repo: "a/b" }), "unread", "a table carrying NOT READ would stand for the day");
  assert.deepEqual(quiet.calls, [], "neither asked nor posted");
  const refused = tracker("a/b");
  held({ world: refused.world, number: Number(TABLE_ROW), labels: ["meta"] });
  refused.world.failures.set("headedCommentIdsText", new Error("HTTP 403"));
  assert.throws(() => postDaysTable({ audit: boardTruthAudit(facts({})), day: DAY, repo: "a/b" }), /403/);
  assert.deepEqual(refused.calls.map((c) => c.op), ["headedCommentIdsText"], "a record that could not be asked is not posted to: it might be there already");
  assert.deepEqual(refused.world.rows.get(Number(TABLE_ROW))!.comments, []);
});

test("the tick posts through boardTruthNow once, a failed post never stops the tick, and the gate really passes it", () => {
  holdAll(tracker().world, [tickRow(10, ["ready"]), tickRow(13, [])]);
  const posts: any[] = [];
  const post = (input: any) => { posts.push(input.day); return "posted"; };
  const audit = boardTruthNow({ openRowsRead: [tickRow(10, ["ready"])], waitFacts: { items: {} }, now: Date.parse("2026-10-08T23:30:00Z") }, wire({ post }));
  assert.deepEqual(posts, ["2026-10-09"], "the day is London's: 23:30 UTC on 8 October is already the 9th in BST");
  assert.equal(audit.findings.length, 0);
  const said: any[] = [];
  const failing = boardTruthNow({ openRowsRead: [tickRow(13, [])], waitFacts: null, now: NOW }, wire({ post: () => { throw new Error("HTTP 502\nbody"); }, log: (message: string) => { said.push(message); } }));
  assert.equal(failing.findings.length, 1, "the audit is returned all the same");
  assert.match(said.join(""), /not posted \(HTTP 502\); the next tick asks again/);
  const gate = workGateSource();
  assert.match(gate, /orgHealthTogether\([^]*repo: repositoryNow\(\), openRowsRead,/, "a gate that never passed it would leave the signal dead, as #2980's fleet facts did");
});

test("no test above reached a remote: the recording gh was never called", () => {
  assert.equal(existsSync(GH_LOG) ? readFileSync(GH_LOG, "utf8") : "", "");
  assert.throws(() => execFileSync("sh", ["-c", "gh positive-control"], { stdio: "ignore" }), "resolved through PATH by the shell, so the test spawns no `gh` itself");
  assert.match(readFileSync(GH_LOG, "utf8"), /positive-control/, "the control: a call that IS made is logged, so the empty log above was a reading");
});
