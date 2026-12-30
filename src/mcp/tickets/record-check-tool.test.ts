/** module: HEY-491 -- `record_check`, over the board's real After-merge route */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { type CheckRecord, EVIDENCE_CHARS } from "../../ticket-mode/after-merge/checks.ts";
import { MAX_PARK_DAYS } from "../../ticket-mode/after-merge/due/park.ts";
import { afterMergeQueueView, afterMergeRoute } from "../../ticket-mode/after-merge/route.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "../../ticket-mode/after-merge/store.ts";
import { WHO_CHARS } from "../../ticket-mode/decisions/answer-decision.ts";
import { CHANGES } from "../action-tools/action-tool.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { attentionItems } from "../needs-attention.ts";
import { CONFIRM_SCHEMA } from "../tool-arguments.ts";
import { checkNowTools } from "./check-now-tool.ts";
import type { Act, Clock, InputSchemaWithId, Restore } from "./record-check-tool.test.types.ts";
import { recordCheckTools } from "./record-check-tool.ts";

const NOW = 9000;
const ID = "HEY-467#1";
const PATH = ["", "api", "after-merge", "HEY-467", "1"].join("/");
const PERSON: Partial<CheckRecord> = { runner: "person", escalation: "legal" };
/** A clock at the tests' own time. */
const fixedClock = (): Clock => ({ now: NOW });
/** `HEY-467#1` as the ticket names it: an agent's check, parked because no runner has what it needs. */
const PARKED: Partial<CheckRecord> = { runner: "agent", needs: { capability: "agents-host", why: "needs the host" } };

/** The real route over a state directory holding the one check `over` makes, and the tool that posts to it; `clock` is the time the board reads, which a test moves. */
function board(over: Partial<CheckRecord> = PERSON, clock: Clock = fixedClock()) {
  const stateDirectory = temporaryDirectory("record-check-");
  const file = afterMergeChecksPath(stateDirectory);
  saveChecks(file, { checks: { [ID]: { id: ID, key: "HEY-467", url: null, line: "The owner picks the licence.", owner: null, runner: "agent", listedAt: 1000, state: "open", ...over } } });
  const route = { stateDir: stateDirectory, now: () => clock.now };
  const client = fakeBoard({ [`POST ${PATH}`]: (body) => present(afterMergeRoute(route, { method: "POST", path: PATH, body }), "the after-merge answer recording the check") });
  const call = (arguments_: Record<string, unknown>) => recordCheckTools({ board: client })[0].call(arguments_);
  const page = (body: Record<string, unknown>) => afterMergeRoute(route, { method: "POST", path: PATH, body });
  return { call, page, calls: client.calls, stored: () => loadChecks(file).checks[ID], view: () => afterMergeQueueView(stateDirectory, clock.now).afterMergeChecks };
}

const asked = { id: ID, result: "passed", evidence: "the licence is chosen", confirm: true };

testEach("HEY-491: record_check closes a check as the page's close does", [
  { name: "a person's check, passed", over: PERSON, result: "passed" },
  { name: "a person's check, failed", over: PERSON, result: "failed" },
  { name: "a parked agent check, passed", over: PARKED, result: "passed" },
  { name: "a parked agent check, failed", over: PARKED, result: "failed" },
], async ({ over, result }) => {
  const tool = board(over);
  const page = board(over);
  const answer = await tool.call({ ...asked, result });
  page.page({ result, evidence: asked.evidence, by: "person" });
  assert.equal(answer.isError, undefined, answer.text);
  assert.deepEqual(tool.calls, [{ method: "POST", path: PATH, body: { result, evidence: asked.evidence, by: "person" } }]);
  assert.deepEqual([tool.stored().state, tool.stored().closedBy, tool.stored().closedAt], [result, "person", NOW]);
  assert.deepEqual(tool.stored(), page.stored());
  assert.deepEqual(tool.view(), page.view());
});

test("HEY-491: a passed check leaves the person's list; a failed one stays on it with its follow-up, which the answer says", async () => {
  const passed = board();
  const answered = await passed.call(asked);
  assert.equal(answered.text, `${ID} is passed, closed by a person: the licence is chosen`);
  assert.deepEqual(passed.view(), []);
  const failed = board();
  const { text } = await failed.call({ ...asked, result: "failed" });
  const [row] = present(failed.view(), "the check view after the failed result");
  assert.deepEqual([row.id, row.state], [ID, "failed"]);
  assert.equal(text, `${ID} is failed, closed by a person: the licence is chosen\nIt stays on the board's page until its follow-up is decided there. The follow-up's text:\n${row.followUpText}`);
});

test("HEY-491: who is sent, kept on the check, and left out when not given", async () => {
  const named = board();
  await named.call({ ...asked, who: "Dana" });
  assert.equal(named.stored().closedWho, "Dana");
  const unnamed = board();
  await unnamed.call(asked);
  assert.ok(!("closedWho" in unnamed.stored()));
});

testEach("HEY-491: record_check answers the route's refusal and changes nothing", [
  { name: "a closed check", over: { ...PERSON, state: "passed", closedBy: "agent", result: "seen" }, args: {}, words: `${ID} is already passed, closed by a verifier run: seen` },
  { name: "a board check", over: { runner: "board" }, args: {}, words: `${ID} is the board's check, which the board watches itself` },
  { name: "an agent check", over: { runner: "agent" }, args: {}, words: `${ID} is an agent's check, which a verifier run closes` },
  { name: "a routed agent check", over: { runner: "agent", needs: { capability: "agents-host", why: "x", routedTo: "mac" } }, args: {}, words: `${ID} is an agent's check, which a verifier run closes` },
  { name: "a ticket check", over: { runner: "ticket" }, args: {}, words: `${ID} waits for the follow-up ticket that does its work` },
  { name: "evidence too long", over: PERSON, args: { evidence: "x".repeat(EVIDENCE_CHARS + 1) }, words: `evidence must be at most ${EVIDENCE_CHARS} characters` },
  { name: "evidence on two lines", over: PERSON, args: { evidence: "one\ntwo" }, words: "evidence must be one line" },
  { name: "a who of two lines", over: PERSON, args: { who: "a\nb" }, words: `who is one line of at most ${WHO_CHARS} characters` },
] as const, async ({ over, args, words }) => {
  const made = board(over as Partial<CheckRecord>);
  const before = made.stored();
  const answer = await made.call({ ...asked, ...args });
  assert.equal(answer.isError, true);
  assert.equal(answer.text, words);
  assert.deepEqual(made.stored(), before);
});

test("HEY-491: an unknown check is refused with the route's words", async () => {
  const path = ["", "api", "after-merge", "HEY-9", "1"].join("/");
  const route = { stateDir: temporaryDirectory("record-check-"), now: () => NOW };
  const client = fakeBoard({ [`POST ${path}`]: (body) => present(afterMergeRoute(route, { method: "POST", path, body }), "the after-merge answer for the unknown check") });
  const answer = await recordCheckTools({ board: client })[0].call({ ...asked, id: "HEY-9#1" });
  assert.deepEqual([answer.isError, answer.text], [true, "no After-merge check HEY-9#1"]);
});

testEach("HEY-491: record_check sends nothing", [
  { name: "without confirm", args: { confirm: undefined }, words: /needs confirm: true/ },
  { name: "with confirm false", args: { confirm: false }, words: /needs confirm: true/ },
  { name: "without evidence", args: { evidence: undefined }, words: /evidence must be a non-empty string/ },
  { name: "with blank evidence", args: { evidence: "  " }, words: /evidence must be a non-empty string/ },
  { name: "for superseded", args: { result: "superseded" }, words: /result must be passed, failed or later/ },
  { name: "without a result", args: { result: undefined }, words: /result must be passed, failed or later/ },
  { name: "for a ticket's key", args: { id: "HEY-467" }, words: /id must be a check's id/ },
], async ({ args, words }) => {
  const made = board();
  const answer = await made.call({ ...asked, ...args });
  assert.equal(answer.isError, true);
  assert.match(answer.text, words);
  assert.deepEqual(made.calls, []);
});

test("HEY-491: the tool's description says the route's own limit on evidence", () => {
  const [tool] = recordCheckTools({ board: fakeBoard({}) });
  assert.ok(tool.description.includes(`one line of at most ${EVIDENCE_CHARS} characters`));
});

/** Run `act` and answer what it logged of After-merge checks. */
async function loggedDuring(act: Act): Promise<string[]> {
  const written: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: unknown) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  await restoringAfter(act, () => { process.stderr.write = original; });
  return written.filter((line) => line.includes("After-merge check"));
}

/** Run `act`, then `restore`, whether or not it threw. */
async function restoringAfter(act: Act, restore: Restore): Promise<void> {
  try {
    await act();
  } finally {
    restore();
  }
}

test("HEY-491: the log has one line for a close that names who, and none for an unnamed or a refused one", async () => {
  const quiet = await loggedDuring(async () => {
    await board().call(asked);
    await board({ runner: "board" }).call({ ...asked, who: "Dana" });
  });
  assert.deepEqual(quiet, []);
  const named = await loggedDuring(() => board().call({ ...asked, result: "failed", who: "Dana" }));
  assert.deepEqual(named, [`ticket:serve: the After-merge check ${ID} is closed failed, by Dana\n`]);
});

test("HEY-491: record_check says what it refuses to do without confirm", async () => {
  const answer = await board().call({ ...asked, confirm: false });
  assert.equal(answer.text, `refused: recording the result of the After-merge check ${ID} needs confirm: true, so it is never done by a default or a guess`);
});

test("HEY-491: record_check's title, hints and arguments", () => {
  const [tool] = recordCheckTools({ board: fakeBoard({}) });
  const [checkNowTool] = checkNowTools({ board: fakeBoard({}) });
  assert.deepEqual([tool.title, tool.annotations], ["Record an After-merge check's result", CHANGES]);
  assert.deepEqual(tool.inputSchema, { type: "object", additionalProperties: false, required: ["id", "result", "evidence", "confirm"], properties: {
    id: { type: "string", description: "the check's id, such as A11-1012#1" },
    result: { type: "string", enum: ["passed", "failed", "later"], description: "what the check showed, or later to park a person's check until a date" },
    evidence: { type: "string", description: `one line, at most ${EVIDENCE_CHARS} characters, saying what was seen, or, with later, why the check waits` },
    until: { type: "string", description: `with later only: the day the check comes back, as YYYY-MM-DD (UTC), at most ${MAX_PARK_DAYS} days on` },
    who: { type: "string", description: "who ran or parked the check, recorded on it and in the board's log" },
    confirm: CONFIRM_SCHEMA,
  } });
  assert.deepEqual((checkNowTool.inputSchema as InputSchemaWithId).properties.id, { type: "string", description: "the check's id, such as A11-1012#1" });
});

const parked = { id: ID, result: "later", until: "1970-01-05", evidence: "the release is held", confirm: true };
const BACK = Date.parse("1970-01-05");

test("HEY-493: a parked check is listed under Watching with its reason and date, and back under Needs you on that day", async () => {
  const clock = { now: NOW };
  const made = board(PERSON, clock);
  const answer = await made.call(parked);
  assert.equal(answer.text, `${ID} is parked until 1970-01-05: the release is held. It is listed under Watching, and comes back to Needs you on that day.`);
  assert.deepEqual(made.calls, [{ method: "POST", path: PATH, body: { result: "later", evidence: parked.evidence, until: parked.until, by: "person" } }]);
  const listed = () => attentionItems({ asks: [], queue: { entries: [], max: 1, afterMergeChecks: made.view() }, health: null }, clock.now).map(({ kind, lane, reason }) => [kind, lane, reason]);
  const watching = [["person-check-parked", "watching", `${ID} waits until 1970-01-05 by the person's choice: the release is held (The owner picks the licence.)`]];
  assert.deepEqual(listed(), watching);
  assert.deepEqual([present(made.view(), "the check view of the parked check")[0].needsYou, present(made.view(), "the check view of the parked check")[0].parkable], [null, true]);
  clock.now = BACK - 1;
  assert.deepEqual(listed(), watching);
  clock.now = BACK;
  assert.deepEqual(listed().map(([kind, lane]) => [kind, lane]), [["person-check", "needs-you"]]);
  assert.deepEqual([present(made.view(), "the check view of the parked check")[0].parked, present(made.view(), "the check view of the parked check")[0].parkable], [undefined, true]);
});

test("HEY-493: a parked check can still be answered", async () => {
  const made = board();
  await made.call(parked);
  await made.call(asked);
  assert.equal(made.stored().state, "passed");
  assert.deepEqual(made.view(), []);
});

testEach("HEY-493: record_check answers a park's refusal with the board's words and changes nothing", [
  { name: "a past day", over: PERSON, args: { until: "1969-12-31" }, words: "until must be a day after today (1970-01-01, UTC)" },
  { name: "over 90 days on", over: PERSON, args: { until: "1970-04-02" }, words: "until must be at most 90 days on, by 1970-04-01" },
  { name: "no day", over: PERSON, args: { until: undefined }, words: "until must be a date, such as 2027-01-15" },
  { name: "an agent's check", over: PARKED, args: {}, words: `${ID} is an agent's check, which only a verifier run postpones` },
  { name: "a day with another result", over: PERSON, args: { result: "passed" }, words: "until goes with the result later only" },
] as const, async ({ over, args, words }) => {
  const made = board(over as Partial<CheckRecord>);
  const before = made.stored();
  const answer = await made.call({ ...parked, ...args });
  assert.deepEqual([answer.isError, answer.text], [true, words]);
  assert.deepEqual(made.stored(), before);
});

test("HEY-493: a park with no reason is refused by the tool and by the route", async () => {
  const made = board();
  const answer = await made.call({ ...parked, evidence: " " });
  assert.equal(answer.text, "evidence must be a non-empty string");
  const words = "evidence must say, in one line, why the check waits";
  assert.deepEqual(made.page({ result: "later", until: parked.until, by: "person" }), [400, { error: words }]);
  assert.deepEqual(made.page({ result: "later", until: parked.until, by: "person", evidence: " " }), [400, { error: words }]);
});

test("HEY-493: the route refuses a park by nobody or by a who of two lines", () => {
  const made = board();
  const body = { result: "later", until: parked.until, evidence: "x" };
  assert.throws(() => made.page({ ...body, by: "session" }), /by must be agent or person/);
  assert.throws(() => made.page({ ...body, by: "person", who: "a\nb" }), /who is one line/);
});

test("HEY-493: the log has one line for a park that names who, and none otherwise", async () => {
  assert.deepEqual(await loggedDuring(() => board().call(parked)), []);
  assert.deepEqual(await loggedDuring(() => board({ runner: "board" }).call({ ...parked, who: "Dana" })), []);
  const made = board();
  assert.deepEqual(await loggedDuring(() => made.call({ ...parked, who: "Dana" })), [`ticket:serve: the After-merge check ${ID} is parked until 1970-01-05, by Dana\n`]);
  assert.deepEqual(made.stored().readAgain, { times: 1, why: parked.evidence, who: "Dana" });
});

test("HEY-493: the tool's description says later, until and the longest park", () => {
  const [tool] = recordCheckTools({ board: fakeBoard({}) });
  assert.ok(tool.description.includes(`The result later parks a person's own check until the date \`until\`, at most ${MAX_PARK_DAYS} days on`));
  assert.ok(tool.description.includes("Only a person's check can be parked."));
});
