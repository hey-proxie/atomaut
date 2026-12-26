// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake that answers from a table of routes and records each call
/** follow_pr: hands the board a pull request no run opened, through the board's own routes */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import { followTools } from "./follow-tool.ts";
import { OWN_TOOL_NAMES } from "../tool-names.ts";

const PULL = "https://github.com/acme/lab/pull/7";

async function call(commandArguments: Record<string, unknown>, routes: Routes = {}) {
  const board = fakeBoard(routes);
  const [tool] = followTools({ board });
  const { text, isError } = await tool.call(commandArguments);
  return { text, isError, calls: board.calls };
}

testEach("a confirmed call posts the pull request and answers the board's words", [
  { name: "a start", args: {}, body: {} },
  { name: "a stop", args: { stop: true }, body: { stop: true } },
], async ({ args: commandArguments, body }) => {
  const answer = await call({ pull: PULL, confirm: true, ...commandArguments }, { "POST /api/pulls/follow": { said: "the board's words" } });
  assert.deepEqual(answer, { text: "the board's words", isError: undefined, calls: [{ method: "POST", path: "/api/pulls/follow", body: { pull: PULL, ...body, confirm: true } }] });
});

test("with no pull it lists each followed pull request in one line, with no confirm", async () => {
  const pulls = [{ url: PULL, since: 1, head: "abcdef1234", state: "is red: gate" }, { url: "https://github.com/acme/lab/pull/8", since: 2, head: null, state: "not read yet" }];
  const listed = await call({}, { "GET /api/pulls/followed": { pulls } });
  assert.equal(listed.text, "2 followed:\nacme/lab #7 at abcdef1: is red: gate\nacme/lab #8: not read yet");
  const empty = await call({}, { "GET /api/pulls/followed": { pulls: [] } });
  assert.equal(empty.text, "no pull request is followed");
});

testEach("a call that is not confirmed, or a stop of nothing, sends the board nothing", [
  { name: "no confirm", args: { pull: PULL }, words: /^refused: following https:.+ needs confirm: true/ },
  { name: "a stop with no confirm", args: { pull: PULL, stop: true }, words: /^refused: ending the following of .+ needs confirm: true/ },
  { name: "a stop with no pull", args: { stop: true, confirm: true }, words: /^pull must name the pull request/ },
], async ({ args: commandArguments, words }) => {
  const answer = await call(commandArguments);
  assert.match(answer.text, words);
  assert.deepEqual([answer.isError, answer.calls], [true, []]);
});

test("the board's refusal is the answer, unchanged, and the tool is refused to a run under any server name", async () => {
  const error = "acme/lab #7 belongs to A-1's run, so the board already follows it: nothing was changed";
  const answer = await call({ pull: PULL, confirm: true }, { "POST /api/pulls/follow": () => [409, { error }] });
  assert.deepEqual([answer.text, answer.isError], [error, true]);
  assert.ok(OWN_TOOL_NAMES.includes("follow_pr"));
});
