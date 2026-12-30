/** A transcript's records as messages. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { lines, message, order, results } from "../growth.test.support.ts";
import { prompt, WORKER } from "../growth-shared.test.support.ts";
import { sessionOfTranscript } from "./messages.ts";

test("the seat is the one the first order names, and a result that quotes another seat's brief does not rename it", () => {
  assert.equal(sessionOfTranscript(WORKER), "worker-9");
  const quoted = lines([...message(1, { id: "q", read: 0, tools: ["Read"] }), { ...results(2), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "You are `worker-77`" }] } }, order(3, "worker-5")]);
  assert.equal(sessionOfTranscript(quoted), "worker-5");
  const promptOnly = lines([prompt(0)]);
  assert.equal(sessionOfTranscript(promptOnly), null);
});
