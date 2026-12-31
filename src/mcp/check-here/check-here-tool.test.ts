/** module: HEY-580 -- `check_here`, and `check_in`'s part for it, over the board's real routes */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { ran, world } from "../../ticket-mode/check-here/check-here.test.support.ts";
import { actionTools } from "../action-tools.ts";
import { NOW } from "../board/board-cases.test.support.ts";
import { BoardRefusalError } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { ToolAnswer } from "../protocol.types.ts";
import { boardTools } from "../server.ts";
import { isBoardMcpTool, MCP_TOOL_NAMES, OWN_TOOL_NAMES } from "../tool-names.ts";
import type { ChecksHereRead, HereView } from "./check-here.types.ts";
import type { CheckInDetail, CheckInTrimmed, Refused, Sent } from "./check-here-tool.test.types.ts";
import { checkHereTools } from "./check-here-tool.ts";
import { checksHerePart } from "./check-in-part.ts";

/** The board `made` as the tools call it: its own `check_here` routes, a refusal thrown as the client throws it. */
function clientOf(made: ReturnType<typeof world>): BoardClient {
  const call = async (method: string, path: string, body: Record<string, unknown> = {}) => {
    const [status, value] = await made.api(method, path, body);
    if (status >= 400) throw new BoardRefusalError(status, String((value as Refused).error));
    return value;
  };
  return { read: (path) => call("GET", path), send: (path, body) => call("POST", path, body) };
}

const toolOf = (board: BoardClient) => checkHereTools({ board })[0];
const START = { check: "readlink /proc/$$/fd/0", from: "A11-7", confirm: true };

test("HEY-580: check_here starts a run, reads it while it runs, and then answers the result text alone", async () => {
  const made = world();
  const tool = toolOf(clientOf(made));
  const started = await tool.call({ ...START, minutes: 7 });
  const [call] = made.calls();
  const { id } = call;
  assert.deepEqual([call.from, call.check, call.minutes], ["A11-7", START.check, 7]);
  assert.equal(started.text, `check ${id} for A11-7 is queued: it waits for a free worker slot. Read it with check_here {"id": "${id}"}`);
  await made.tick();
  const running = await tool.call({ id });
  assert.equal(running.text, `check ${id} for A11-7 is running, with 7 minutes from its start. Read it again with check_here {"id": "${id}"}`);
  made.transcribe(id, [ran("readlink /proc/$$/fd/0", "/dev/null")]);
  await made.answers(id, { kind: "passed", reason: "closed", commands: ["readlink /proc/$$/fd/0"] });
  assert.deepEqual(await tool.call({ id }), { text: made.resultOf(id).text });
});

test("HEY-580: check_here {id} and check_in show the identical text, and answer_session_ask sends it unchanged", async () => {
  const made = world();
  const id = await made.start();
  made.transcribe(id, [ran("a", "after\n/dev/null")]);
  await made.answers(id, { kind: "passed", reason: "ok", commands: ["a"] });
  const { text } = await toolOf(clientOf(made)).call({ id });
  const [, list] = await made.api("GET", "/api/checks-here");
  const routes = { "GET /api/checks-here": list };
  const checkIn = present(boardTools(fakeBoard(routes), { now: () => made.clock.at }).find(({ name }) => name === "check_in"), "check_in");
  const concise = await checkIn.call({});
  assert.ok(concise.text.includes(`Checks run here for other tickets:\n${text}\n`), concise.text);
  const answered = await checkIn.call({ detail: true });
  const detail = JSON.parse(answered.text) as CheckInDetail;
  assert.deepEqual(detail.checksHere.map((each) => each.text), [text]);
  const session = fakeBoard({ "POST /api/session-asks/A11-7/answer": { ask: "ask" } });
  const answer = present(actionTools({ board: session }).find(({ name }) => name === "answer_session_ask"), "answer_session_ask");
  await answer.call({ key: "A11-7", ask: "ask", result: text });
  assert.deepEqual(session.calls.map((each) => (each as Sent).body), [{ ask: "ask", result: text }]);
});

test("HEY-580: a start held by the board says what it waits for, and a read of it too", async () => {
  const board = fakeBoard({
    "POST /api/queue/A11-7/check-here": { id: "h1", waits: "the Claude allowance" },
    "GET /api/checks-here/h1": { id: "h1", from: "A11-7", state: "queued", waits: "the Claude allowance", minutes: 10 },
  });
  const started = await toolOf(board).call(START);
  assert.match(started.text, /is queued: it waits for the Claude allowance\./);
  assert.deepEqual(board.calls.map((each) => (each as Sent).body), [{ check: START.check, confirm: true }], "no minutes are sent when none are given");
  const read = await toolOf(board).call({ id: " h1 " });
  assert.match(read.text, /is queued, waiting for the Claude allowance\./);
  const running = await toolOf(fakeBoard({ "POST /api/queue/A11-7/check-here": { id: "h2", waits: null } })).call(START);
  assert.match(running.text, /^check h2 for A11-7 has started\./);
});

testEach("HEY-580: check_here sends nothing and is refused", [
  { name: "without confirm", arguments_: { check: "c", from: "A11-7" }, says: /^refused: running a check for A11-7 on this host needs confirm: true/ },
  { name: "without from", arguments_: { check: "c", confirm: true }, says: /from must be a ticket's key/ },
  { name: "without check", arguments_: { from: "A11-7", confirm: true }, says: /check must be a non-empty string/ },
  { name: "with 1.5 minutes", arguments_: { ...START, minutes: 1.5 }, says: /minutes must be a whole number of at least 1/ },
  { name: "with id and check", arguments_: { id: "h1", check: "c" }, says: /not both/ },
  { name: "with id and from", arguments_: { id: "h1", from: "A11-7" }, says: /not both/ },
  { name: "with id and minutes", arguments_: { id: "h1", minutes: 5 }, says: /not both/ },
], async ({ arguments_, says }) => {
  const board = fakeBoard({});
  const answer: ToolAnswer = await toolOf(board).call(arguments_);
  assert.equal(answer.isError, true);
  assert.match(answer.text, says);
  assert.deepEqual(board.calls, []);
});

test("HEY-580: the board's own refusal of a start or a read is answered", async () => {
  const made = world();
  const tool = toolOf(clientOf(made));
  const overTime = await tool.call({ ...START, minutes: 61 });
  const unknown = await tool.call({ id: "h0" });
  assert.match(overTime.text, /minutes is a whole number from 1 to 60/);
  assert.match(unknown.text, /the board has no check h0/);
});

test("HEY-580: check_here is offered after record_check, and is refused to a run under any server name", () => {
  const names = boardTools(fakeBoard({})).map(({ name }) => name);
  assert.equal(names[names.indexOf("record_check") + 1], "check_here");
  assert.equal(MCP_TOOL_NAMES[MCP_TOOL_NAMES.indexOf("record_check") + 1], "check_here");
  assert.ok(OWN_TOOL_NAMES.includes("check_here"));
  assert.ok(isBoardMcpTool("mcp__anything__check_here"));
});

/** An ended call, `id`, that ended `agoMinutes` before {@link NOW}. */
const endedAgo = (id: string, agoMinutes: number): HereView =>
  ({ id, from: "A11-7", check: "c", minutes: 10, askedAt: 0, state: "ended", verdict: "failed", text: `TEXT ${id}`, endedAt: NOW - agoMinutes * 60_000 });

const partOf = (checks: readonly HereView[]) => checksHerePart({ value: { checks } satisfies ChecksHereRead, failure: null }, NOW - 20 * 60_000);

test("HEY-580: check_in shows the 3 newest results whole, then a line for each older one in the window and each run under way", () => {
  const under: HereView = { id: "h8", from: "A11-8", check: "c", minutes: 10, askedAt: 0, state: "queued", waits: "the login" };
  const atStart = endedAgo("h4", 20);
  assert.deepEqual(partOf([atStart, endedAgo("h9", 21), under, endedAgo("h1", 1), endedAgo("h3", 3), endedAgo("h2", 2)]), [
    "Checks run here for other tickets:", "TEXT h1", "", "TEXT h2", "", "TEXT h3", "",
    "Not shown whole:\n- h4 for A11-7: FAILED, ended 17:40Z: check_here {\"id\": \"h4\"}\n- h8 for A11-8: queued, waiting for the login",
  ]);
});

test("HEY-580: check_in says nothing of checks when there are none, and why when they were not read", () => {
  assert.deepEqual(partOf([]), []);
  assert.deepEqual(partOf([endedAgo("h9", 30)]), []);
  assert.deepEqual(partOf([{ id: "h8", from: "A11-8", check: "c", minutes: 10, askedAt: 0, state: "running" }]), ["Checks run here for other tickets:", "Not shown whole:\n- h8 for A11-8: running, with 10 minutes from its start"]);
  assert.deepEqual(checksHerePart({ value: null, failure: "no route" }, 0), ["Checks run here: not read (no route)"]);
  assert.deepEqual(checksHerePart({ value: null, failure: null }, 0), ["Checks run here: not read (not served)"]);
  const [cut] = checksHerePart({ value: null, failure: "y".repeat(500) }, 0);
  assert.ok(cut.length < 200, String(cut.length));
});

test("HEY-580: the lines of older results are cut to their room", () => {
  const many = Array.from({ length: 200 }, (_, index) => endedAgo(`h${index}`, 1));
  const section = partOf(many).join("\n");
  assert.ok(section.length < 2000, String(section.length));
});

test("HEY-580: a detail that is too large drops check results before anything else, and names them", async () => {
  const checks = Array.from({ length: 100 }, (_, index) => ({ ...endedAgo(`h${index}`, 1), text: "x".repeat(4000) }));
  const routes = { "GET /api/checks-here": { checks } };
  const change = { key: "A11-600", kind: "started", model: "opus", effort: "high", instance: null, at: NOW };
  const board = fakeBoard({ ...routes, [`GET /api/run-changes?since=${NOW - 20 * 60_000}`]: { changes: [change], latest: {} } });
  const checkIn = present(boardTools(board, { now: () => NOW }).find(({ name }) => name === "check_in"), "check_in");
  const answer = await checkIn.call({ detail: true });
  const detail = JSON.parse(answer.text) as CheckInTrimmed;
  assert.equal(detail.changes.length, 1);
  assert.ok(detail.checksHere.length < 100);
  assert.match(JSON.stringify(detail.omitted), /check_here with each id under keys/);
  assert.ok(JSON.stringify(detail.omitted).includes('"h99"'), JSON.stringify(detail.omitted));
});
