// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake that answers from a table of routes and records each call
/**
 * HEY-138: move_ticket moves a moved repository's queued run through the board's own route
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import { moveTools } from "./move-tool.ts";
import type { SchemaWithRequired } from "../tool-arguments.types.ts";
import { OWN_TOOL_NAMES } from "../tool-names.ts";

const FILED = { key: "B-9", url: "https://tracker.example.invalid/B-9", board: "atomaut" };
const ROUTES: Routes = { "POST /api/tracker/X-1/move": { key: "X-1", filed: FILED, state: "Canceled", done: ["comment", "decision", "state", "remove"] } };

async function call(commandArguments: Record<string, unknown>, routes: Routes = ROUTES) {
  const board = fakeBoard(routes);
  const [tool] = moveTools({ board });
  return { tool, ...(await tool.call(commandArguments)), calls: board.calls };
}

test("HEY-138: a confirmed move posts the ticket's move route and says where it went", async () => {
  const { text, isError, calls } = await call({ key: "X-1", confirm: true });
  assert.deepEqual({ text, isError, calls }, { text: "moved X-1 to B-9 on atomaut: https://tracker.example.invalid/B-9; X-1 is Canceled and off the queue", isError: undefined,
    calls: [{ method: "POST", path: "/api/tracker/X-1/move", body: { confirm: true } }] });
});

test("HEY-138: a repository, a state and a name given are sent", async () => {
  const { calls } = await call({ key: "X-1", repo: "hey-proxie/atomaut", state: "Duplicate", who: "the chairman", confirm: true });
  assert.deepEqual(calls[0].body, { repo: "hey-proxie/atomaut", state: "Duplicate", who: "the chairman", confirm: true });
});

testEach("without confirm: true the board is sent nothing", [
  { name: "no confirm", args: { key: "X-1" } },
  { name: "confirm: false", args: { key: "X-1", confirm: false } },
], async ({ args: commandArguments }) => {
  const { text, isError, calls } = await call(commandArguments);
  assert.deepEqual({ text, isError, calls }, { text: "refused: moving X-1 to another board needs confirm: true, so it is never done by a default or a guess", isError: true, calls: [] });
});

test("HEY-138: a move that filed the ticket and did not finish is an error that names the new ticket", async () => {
  const { text, isError } = await call({ key: "X-1", confirm: true }, { "POST /api/tracker/X-1/move": { key: "X-1", filed: FILED, done: ["comment"], failed: "decision: the tracker is down" } });
  assert.deepEqual({ text, isError }, { isError: true,
    text: "filed B-9 on atomaut: https://tracker.example.invalid/B-9, but X-1 is not fully moved (decision: the tracker is down; done: comment). Call move_ticket again to finish it: it files nothing twice" });
});

test("HEY-138: a move only a person can finish does not say to call it again", async () => {
  const { text } = await call({ key: "X-1", confirm: true }, { "POST /api/tracker/X-1/move": { key: "X-1", filed: FILED, done: [], byHand: true, failed: "X-1 started: finish by hand" } });
  assert.equal(text, "filed B-9 on atomaut: https://tracker.example.invalid/B-9, but X-1 is not fully moved (X-1 started: finish by hand; nothing else was done).");
});

test("HEY-138: the board's refusal is the tool's answer unchanged", async () => {
  const error = "X-1 is not a queued run of a moved repository: nothing was moved";
  const { text, isError } = await call({ key: "X-1", confirm: true }, { "POST /api/tracker/X-1/move": () => [409, { error }] });
  assert.deepEqual({ text, isError }, { text: error, isError: true });
});

test("HEY-138: the tool cancels and removes, needs the key and confirm, and is refused to a run under any server name", async () => {
  const { tool } = await call({});
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: true, openWorldHint: true });
  assert.deepEqual((tool.inputSchema as SchemaWithRequired).required, ["key", "confirm"]);
  assert.ok(OWN_TOOL_NAMES.includes("move_ticket"));
});
