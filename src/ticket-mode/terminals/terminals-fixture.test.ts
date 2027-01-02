/**
 * The double's own doings (HEY-697): the test's clock, and an answer lost before or after the work.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { terminalsFixture } from "./terminals-fixture.ts";
import { isUnanswered, TerminalUnansweredError } from "./unanswered.ts";

const ORDER = { name: "t-nbf-1", folder: "/work/nbf-1", env: {}, agentArguments: [], what: "NBF-1", beforeAgent: async () => {} };

test("HEY-697: the double stamps what is asked of it with the test's clock", async () => {
  let time = 5;
  const double = terminalsFixture(() => time);
  await double.terminals.ready();
  time = 9;
  await double.terminals.list();
  assert.deepEqual(double.asked, [{ operation: "server", at: 5 }, { operation: "list", at: 9 }]);
});

test("HEY-697: an answer lost after the work leaves it done, and one lost before does not", async () => {
  const double = terminalsFixture();
  const { pane, workspace } = await double.terminals.start(ORDER);
  double.loseAnswer("prompt", "after");
  await assert.rejects(double.terminals.prompt(pane, "done"), isUnanswered);
  double.loseAnswer("press", "before");
  const pressed = double.terminals.press(pane, ["esc"]);
  await assert.rejects(pressed, TerminalUnansweredError);
  const { prompts, keys } = double.at(pane);
  assert.deepEqual([prompts, keys], [["done"], []]);
  double.loseAnswer("close", "after");
  await assert.rejects(double.terminals.close(workspace), TerminalUnansweredError);
  assert.deepEqual(await double.terminals.list(), []);
});

test("HEY-697: the double notes a start once", async () => {
  const double = terminalsFixture();
  await double.terminals.start(ORDER);
  assert.deepEqual(double.asked, [{ operation: "start", at: 0 }]);
});

test("HEY-697: the double refuses one start only", async () => {
  const double = terminalsFixture();
  double.refuseStart("invalid_agent_name");
  await assert.rejects(double.terminals.start(ORDER), /invalid_agent_name/);
  await double.terminals.start(ORDER);
});

test("HEY-697: a refusal is not unanswered", () => {
  const refusal = Object.assign(new Error("agent_blocked"), { stderr: "agent_blocked" });
  assert.equal(isUnanswered(refusal), false);
  assert.equal(isUnanswered(new TerminalUnansweredError("lost")), true);
});
