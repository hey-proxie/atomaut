/** module: HEY-297 -- `atomaut mcp`'s `start_anyway` */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { startAnywayTools } from "./start-anyway-tool.ts";

const ROUTE = `POST ${["", "api", "queue", "HEY-2", "start-anyway"].join("/")}`;
const HEADING = "## Decisions (Dana, 2026-12-22)";

/** `start_anyway` called with `arguments_` on a board whose route answers `answer`. */
async function call(arguments_: Record<string, unknown>, answer: [number, unknown] = [200, { entries: [], startedAnyway: { heading: HEADING, past: "HEY-1" } }]) {
  const board = fakeBoard({ [ROUTE]: () => answer });
  const result = await startAnywayTools({ board })[0].call(arguments_);
  return { ...result, calls: board.calls };
}

test("HEY-297: start_anyway sends the reason to the board's start-anyway route and says what was done", async () => {
  const { text, calls } = await call({ key: "HEY-2", reason: "the host is idle", confirm: true });
  assert.deepEqual(calls.map((each) => ("body" in each ? each.body : null)), [{ reason: "the host is idle" }]);
  assert.equal(text, `started HEY-2 anyway, past its overlap with HEY-1; the reason is recorded in its Decisions under "${HEADING}"; HEY-2 is no longer on the board`);
});

test("HEY-297: start_anyway says a run nothing holds any more starts on its own", async () => {
  const { text, isError } = await call({ key: "HEY-2", reason: "idle", confirm: true }, [200, { startedAnyway: { heading: HEADING, past: null } }]);
  assert.equal(isError, undefined);
  assert.match(text, /^nothing holds HEY-2 any more, so it starts on its own;/);
});

testEach("HEY-297: start_anyway without confirm or a reason changes nothing", [
  { name: "no confirm", args: { key: "HEY-2", reason: "idle" }, refusal: /needs confirm: true/ },
  { name: "no reason", args: { key: "HEY-2", confirm: true }, refusal: /reason must be a non-empty string/ },
], async ({ args: arguments_, refusal }) => {
  const { text, isError, calls } = await call(arguments_);
  assert.equal(isError, true);
  assert.match(text, refusal);
  assert.deepEqual(calls, []);
});

test("HEY-297: start_anyway answers the board's own sentence when it refuses", async () => {
  const { text, isError } = await call({ key: "HEY-2", reason: "idle", confirm: true }, [400, { error: "nothing overlaps HEY-2 now" }]);
  assert.equal(isError, true);
  assert.match(text, /nothing overlaps HEY-2 now/);
});

test("HEY-297: start_anyway sends who, so an agent's act is not recorded under the key's person", async () => {
  const { calls } = await call({ key: "HEY-2", reason: "idle", who: "the managing agent", confirm: true });
  assert.deepEqual(calls.map((each) => ("body" in each ? each.body : null)), [{ reason: "idle", who: "the managing agent" }]);
});

test("HEY-557: start_anyway's description says a refusal names what holds the run and the unlink call", () => {
  assert.match(startAnywayTools({ board: fakeBoard({}) })[0].description, /its answer says what holds the run, and for a ticket the unlink call that ends the wait/);
});

