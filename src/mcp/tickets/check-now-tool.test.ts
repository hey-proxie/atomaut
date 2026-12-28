/** module: HEY-469 -- `check_now` */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { checkNowTools } from "./check-now-tool.ts";

const ROUTE = `POST ${["", "api", "after-merge", "A11-1012", "1", "check-now"].join("/")}`;

/** `check_now` called with `arguments_` on a board whose route answers `answer`. */
async function call(arguments_: Record<string, unknown>, answer: [number, unknown] = [200, {}]) {
  const board = fakeBoard({ [ROUTE]: () => answer });
  const result = await checkNowTools({ board })[0].call(arguments_);
  return { ...result, bodies: board.calls.map((each) => ("body" in each ? each.body : null)) };
}

test("HEY-469: check_now sends confirm and who to the check's route and says a run takes it later", async () => {
  const { text, bodies } = await call({ id: "A11-1012#1", who: "Dana", confirm: true });
  assert.deepEqual(bodies, [{ confirm: true, who: "Dana" }]);
  assert.equal(text, "A11-1012#1 is due now; a verifier run takes it at a tracker refresh once a check-run place is free (at most 2 run at once)");
  const unnamed = await call({ id: "A11-1012#1", confirm: true });
  assert.deepEqual(unnamed.bodies, [{ confirm: true }]);
});

testEach("HEY-469: check_now makes no call without confirm or a check's id", [
  { name: "no confirm", args: { id: "A11-1012#1" }, refusal: /needs confirm: true/ },
  { name: "no id", args: { confirm: true }, refusal: /id must be a non-empty string/ },
  { name: "a ticket's key", args: { id: "A11-1012", confirm: true }, refusal: /id must be a check's id/ },
  { name: "a path", args: { id: "../x#1", confirm: true }, refusal: /id must be a check's id/ },
], async ({ args: arguments_, refusal }) => {
  const { text, isError, bodies } = await call(arguments_);
  assert.equal(isError, true);
  assert.match(text, refusal);
  assert.deepEqual(bodies, []);
});

test("HEY-469: check_now answers the board's own sentence when it refuses", async () => {
  const { text, isError } = await call({ id: "A11-1012#1", confirm: true }, [409, { error: "A11-1012#1 is the board's check, which the board watches itself" }]);
  assert.equal(isError, true);
  assert.match(text, /is the board's check/);
});
