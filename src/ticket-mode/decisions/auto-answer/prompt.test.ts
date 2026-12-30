import assert from "node:assert/strict";
import { test } from "node:test";

import { SOURCES } from "./answer-fixture.ts";
import { answerPrompt } from "./prompt.ts";

test("A11-438: the prompt holds the question and every source under its label, and asks for one JSON object", () => {
  const prompt = answerPrompt("Which repository?", SOURCES);
  assert.ok(prompt.includes("<question>\nWhich repository?\n</question>"));
  assert.ok(prompt.includes(`<source label="the ticket A11-2">\nt\n</source>`) && prompt.includes(`<source label="agent-org's AGENTS.md">`));
  assert.match(prompt, /ONE JSON object/);
  assert.match(prompt, /"never": <null, or the id of the item>/);
  for (const listed of ["- outward:", "- access:", "- discard:", "- frozen:", "- legal:", "- reserved:", "- contradicts:", "signing in, or a new access between hosts", "another screen reader stack", "a decision the ticket marks as the person's"]) assert.ok(prompt.includes(listed), listed);
});
