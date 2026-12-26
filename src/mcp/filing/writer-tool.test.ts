// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake that answers from a table of routes and records each call
/**
 * HEY-161: write_tickets posts a quick, auto placed request to /api/writer as an agent's, and answers the id of the request that call made
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import { writerTools } from "./writer-tool.ts";

const run = (id: string, request: string) => ({ id, request, mode: "quick", status: "queued", form: {} });
/** The route's answer when three requests are on the board: the list, and the id of the one just made, which is not the first. */
const QUEUED: Routes = { "POST /api/writer": (body) => [200, { runs: [run("w1", "an older request"), run("w2", "another older one"), run("w9", String(body.request))], id: "w9" }] };

async function call(arguments_: Record<string, unknown>, routes: Routes = QUEUED) {
  const board = fakeBoard(routes);
  const tool = writerTools({ board }).find(({ name }) => name === "write_tickets")!;
  return { ...(await tool.call(arguments_)), calls: board.calls };
}

test("HEY-161: write_tickets sends the request to /api/writer as an agent's quick, auto placed request", async () => {
  const { calls, isError } = await call({ request: "Add a retry button to the board", confirm: true });
  assert.equal(isError, undefined);
  assert.deepEqual(calls, [{ method: "POST", path: "/api/writer", body: { request: "Add a retry button to the board", mode: "quick", placement: "auto", agent: "mcp" } }]);
});

test("HEY-161: its answer names the id of the request this call made, not the ids of the other requests the route lists", async () => {
  const { text, isError } = await call({ request: "Add a retry button to the board\nwith a confirm dialog", mode: "quick", placement: "auto", confirm: true });
  assert.equal(isError, undefined);
  assert.equal(text, "queued new-ticket request w9 (quick, auto placement): \"Add a retry button to the board\"");
  assert.ok(!/w1|w2/.test(text));
});

testEach("HEY-161: without confirm: true nothing is sent", [
  { name: "confirm absent", args: { request: "Add a button" } },
  { name: "confirm false", args: { request: "Add a button", confirm: false } },
], async ({ args: arguments_ }) => {
  const { text, isError, calls } = await call(arguments_);
  assert.deepEqual({ text, isError, calls }, { text: "refused: asking the ticket writer for tickets for \"Add a button\" needs confirm: true, so it is never done by a default or a guess", isError: true, calls: [] });
});

testEach("HEY-161: a mode or placement other than the one an agent may use is refused by name, and nothing is sent", [
  { name: "grill", args: { request: "a", mode: "grill", confirm: true }, text: "mode must be quick, the only one an agent's request takes" },
  { name: "manual placement", args: { request: "a", placement: "manual", confirm: true }, text: "placement must be auto, the only one an agent's request takes" },
  { name: "an empty request", args: { request: "  ", confirm: true }, text: "request must be a non-empty string" },
], async ({ args: arguments_, text }) => {
  const answer = await call(arguments_);
  assert.deepEqual({ text: answer.text, isError: answer.isError, calls: answer.calls }, { text, isError: true, calls: [] });
});

testEach("HEY-161: a refusal of the board, such as a hold, is the tool's answer word for word", [
  { name: "the daily cap", status: 429, error: "held by the daily cap of 10 agent-filed tickets" },
  { name: "a full tracker", status: 429, error: "held because the tracker is near or at its issue limit" },
  { name: "three requests unfinished", status: 400, error: "3 new-ticket requests are unfinished already: finish or stop one before you add another" },
], async ({ status, error }) => {
  const answer = await call({ request: "a", confirm: true }, { "POST /api/writer": () => [status, { error }] });
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text: error, isError: true });
});

test("HEY-161: a board that answers no id is told so, not answered with a request's id that is not this call's", async () => {
  const answer = await call({ request: "a", confirm: true }, { "POST /api/writer": { runs: [run("w1", "older")] } });
  assert.equal(answer.isError, true);
  assert.match(answer.text, /the board answered no id for the request/);
});

test("HEY-285: write_tickets with retry_of has the board ask the failed request's own text again, and takes no request beside it", async () => {
  const routes: Routes = { "POST /api/writer/w1-retry/retry": { id: "w5" } };
  const { text, calls } = await call({ retry_of: "w1-retry", confirm: true }, routes);
  assert.equal(text, "queued new-ticket request w5, the text of w1-retry again, not counted against the daily cap");
  assert.deepEqual(calls, [{ method: "POST", path: "/api/writer/w1-retry/retry", body: { agent: "mcp" } }]);
  for (const arguments_ of [{ retry_of: "w1", request: "x", confirm: true }, { retry_of: "w1" }]) {
    const refused = await call(arguments_, routes);
    assert.deepEqual([refused.isError, refused.calls], [true, []]);
  }
});
