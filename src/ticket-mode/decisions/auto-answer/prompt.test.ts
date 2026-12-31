import assert from "node:assert/strict";
import { test } from "node:test";

import { ESCALATION_ITEMS } from "../escalation.ts";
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

test("HEY-622: a run's own question keeps its whole prompt, word for word", () => {
  assert.equal(answerPrompt(" Which repository? ", [{ label: "the ticket A11-2", text: "t" }, { label: "the parent ticket", text: "p" }]), [
    "An unattended software worker stopped to ask a person the question below. Answer it ONLY if the sources below already settle it: a decision written down, a name stated, a rule given.",
    "Do not guess, do not reason from what is usual, and do not decide anything the sources leave open: then answer with confidence 0.",
    "Some things are never answered without a person. \"never\" is the id of the item below that the question or your answer falls on, or null when it falls on none:",
    ...ESCALATION_ITEMS.map(({ id, words }) => `- ${id}: ${words}`),
    "- access: money; signing in, or a new access between hosts",
    "- outward: publishing or announcing",
    "- discard: deleting data",
    "- frozen: a pinned version of the fleet or its workers; switching the fleet to another screen reader stack",
    "- contradicts: a decision the ticket marks as the person's",
    "Reply with ONE JSON object and nothing else: {\"answer\": \"<the answer, in one or two sentences>\", \"confidence\": <0 to 1, how sure you are the sources settle it>, \"sources\": [\"<the label of each source that says so>\"], \"never\": <null, or the id of the item>}.",
    "",
    "<question>\nWhich repository?\n</question>",
    "",
    "<source label=\"the ticket A11-2\">\nt\n</source>\n\n<source label=\"the parent ticket\">\np\n</source>",
  ].join("\n"));
});
