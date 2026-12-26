// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the boards are fakes in memory and on the loopback; nothing is run and no network is reached
/**
 * HEY-447: set_max sets how many runs the board works at once through the Settings page's route
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { boardClientOf } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { fakeBoard, serveFakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import { OWN_TOOL_NAMES } from "../tool-names.ts";
import { maxTools } from "./max-tool.ts";

const queue = (max: number) => ({ max, entries: [{ phase: "queued" }, { phase: "queued" }, { phase: "running" }] });
const ROUTES: Routes = { "GET /api/queue": queue(3), "POST /api/max": (body) => [200, queue(Number(body.max))] };

async function call(arguments_: Record<string, unknown>) {
  const board = fakeBoard(ROUTES);
  const [tool] = maxTools({ board });
  return { tool: tool!, ...(await tool!.call(arguments_)), calls: board.calls };
}

test("HEY-447: a confirmed set_max posts the page's route and answers the old and new number and how many are queued", async () => {
  const { text, isError, calls, tool } = await call({ max: 10, confirm: true });
  assert.deepEqual({ text, isError }, { text: "set max from 3 to 10; 2 queued", isError: undefined });
  assert.deepEqual(calls, [{ method: "GET", path: "/api/queue" }, { method: "POST", path: "/api/max", body: { max: 10, by: "set_max" } }]);
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: false, openWorldHint: false });
  assert.ok(OWN_TOOL_NAMES.includes("set_max"), "refused to a run under any server name");
});

test("HEY-447: the number already in force is said, and nothing is sent", async () => {
  const { text, calls } = await call({ max: 3, confirm: true });
  assert.equal(text, "max is 3 already, so nothing was sent; 2 queued");
  assert.deepEqual(calls, [{ method: "GET", path: "/api/queue" }]);
});

/** What set_max says to `arguments_` on `board`: its answer, or what it threw. */
async function answerText(board: ReturnType<typeof fakeBoard>, arguments_: Record<string, unknown>): Promise<string> {
  try {
    const answer = await maxTools({ board })[0]!.call(arguments_);
    return answer.text;
  } catch (error) {
    return (error as Error).message;
  }
}

testEach("HEY-447: without confirm: true, or with a max that is no whole number of 1 or more, the board is sent nothing", [
  { name: "no confirm", args: { max: 10 }, text: "refused: setting how many runs work at once to 10 needs confirm: true, so it is never done by a default or a guess" },
  { name: "zero", args: { max: 0, confirm: true }, text: "max must be a whole number of 1 or more" },
  { name: "a fraction", args: { max: 2.5, confirm: true }, text: "max must be a whole number of 1 or more" },
  { name: "a string", args: { max: "4", confirm: true }, text: "max must be a whole number of 1 or more" },
  { name: "no max", args: { confirm: true }, text: "max must be a whole number of 1 or more" },
], async ({ args: arguments_, text }) => {
  const board = fakeBoard(ROUTES);
  assert.equal(await answerText(board, arguments_), text);
  assert.deepEqual(board.calls, []);
});

test("HEY-447: two boards, each with its own port and key, are each set by their own client and read back their own number", async () => {
  await using first = await servedBoard("key-one", 3);
  await using second = await servedBoard("key-two", 10);
  await setMax(first.client, 5);
  await setMax(second.client, 12);
  assert.deepEqual([await numberOf(first.client), await numberOf(second.client)], [5, 12]);
});

const setMax = (client: BoardClient, max: number) => maxTools({ board: client })[0]!.call({ max, confirm: true });

async function numberOf(client: BoardClient): Promise<number> {
  const read = (await client.read("/api/queue")) as ReturnType<typeof queue>;
  return read.max;
}

/** A board on a port and a `key` of its own that keeps the number it is sent, from `start`, and a client of it. */
async function servedBoard(key: string, start: number) {
  let max = start;
  const board = await serveFakeBoard({ "GET /api/queue": () => [200, queue(max)], "POST /api/max": (body) => { max = Number(body.max); return [200, queue(max)]; } }, key);
  return { client: boardClientOf(board.port, key), [Symbol.asyncDispose]: board.close };
}
