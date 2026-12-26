// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake in memory; nothing is run and no network is reached
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { A11_232, NOW, PR_2017_RUN, queueOf } from "../board/board-cases.test.support.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import type { KeyReadRecord } from "./ticket-keys.types.ts";
import { readTools } from "../read-tools.ts";

const URL = "https://github.com/a11ign/lab/pull/12";
const LONG = "A very long title ".repeat(10);
const DONE = { ...PR_2017_RUN, ticket: { ...PR_2017_RUN.ticket, key: "A11-390", title: LONG }, phase: "finished", outcome: { kind: "ready-pr", reason: "opened", prs: [{ url: URL }] }, pullStates: { [URL]: "merged" } };
const ROUTES: Routes = {
  "GET /api/queue": queueOf([A11_232]),
  "GET /api/queue/A11-390": { entry: DONE, runLog: [] },
  "GET /api/tracker/A11-600/text": { key: "A11-600", title: "Not started", status: "Todo", url: "https://tracker.invalid/A11-600", description: "", comments: null },
};

const call = async (arguments_: Record<string, unknown>) => {
  const board = fakeBoard(ROUTES);
  const tool = readTools({ board, now: () => NOW }).find(({ name }) => name === "ticket");
  assert.ok(tool);
  return { ...(await tool.call(arguments_)), calls: board.calls };
};

test("ticket with keys answers one line each in the order asked: run, tracker-only, and unreadable, without one failing the rest", async () => {
  const { text, isError } = await call({ keys: ["A11-600", "A11-999", "A11-390"] });
  assert.equal(isError, undefined, text);
  const lines = text.split("\n");
  assert.equal(lines.length, 3, text);
  assert.equal(lines[0], "A11-600: Not started | no run on the board; tracker: Todo");
  assert.match(lines[1], /^A11-999: not read: no route/);
  assert.match(lines[2], /^A11-390: A very long title .{0,80}… \| finished, .+, outcome ready-pr \| a11ign\/lab #12 merged$/);
  assert.equal(lines[2].split(" | ", 1)[0].length, "A11-390: ".length + 90);
});

test("ticket with keys and detail: true answers each key's record, tracker read or error as JSON", async () => {
  const { text } = await call({ keys: ["A11-390", "A11-600", "A11-999"], detail: true });
  const records = JSON.parse(text) as KeyReadRecord[];
  assert.deepEqual(records.map(({ key }) => key), ["A11-390", "A11-600", "A11-999"]);
  assert.ok(records[0].run && records[1].ticket && records[2].error);
});

testEach("ticket refuses key and keys together, neither, too many, and text with keys, reading nothing", [
  { name: "both", args: { key: "A11-1", keys: ["A11-2"] }, said: /^give key, for one ticket, or keys, for up to 20, and not both$/ },
  { name: "neither", args: {}, said: /^give key, for one ticket, or keys/ },
  { name: "too many", args: { keys: Array.from({ length: 21 }, (_, at) => `A11-${at}`) }, said: /^keys takes at most 20 keys, not 21$/ },
  { name: "empty", args: { keys: [] }, said: /^keys must be a list/ },
  { name: "malformed", args: { keys: ["A11-1", "no key"] }, said: /^keys\[1\] must be a ticket's key/ },
  { name: "text", args: { keys: ["A11-1"], text: true }, said: /^text is for one ticket: give key, not keys$/ },
], async ({ args: arguments_, said }) => {
  const answer = await call(arguments_);
  assert.equal(answer.isError, true);
  assert.match(answer.text, said);
  assert.deepEqual(answer.calls, []);
});
