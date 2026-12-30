import assert from "node:assert/strict";
import { test } from "node:test";

import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { canAutoAnswer } from "./auto-answer.ts";
import { run } from "./auto-answer/answer-fixture.ts";

const ON = { on: true, reviews: false, threshold: 0.9, model: "haiku" };
const asked = (escalation?: string): Outcome => ({ kind: "needs-human", reason: "Off the escalation list: which repository?", ...(escalation !== undefined && { escalation }) });

test("HEY-52: the answerer takes only a question on a live run that names no item of the escalation list, with the key on, and never the same question twice", () => {
  assert.equal(canAutoAnswer(ON, run(), asked()), true, "off the list");
  for (const item of ["outward", "access", "discard", "frozen", "legal", "reserved", "contradicts"]) assert.equal(canAutoAnswer(ON, run(), asked(item)), false, item);
  assert.equal(canAutoAnswer({ ...ON, on: false }, run(), asked()), false, "the key off");
  assert.equal(canAutoAnswer(undefined, run(), asked()), false, "no key: off");
  assert.equal(canAutoAnswer(ON, run({ workspace: undefined }), asked()), false, "no agent to send the answer to");
  assert.equal(canAutoAnswer(ON, run({ talk: true }), asked()), false, "a talk session's person is in its terminal");
  assert.equal(canAutoAnswer(ON, run({ batch: "B1" }), asked()), false, "a batch's run");
  assert.equal(canAutoAnswer(ON, run(), { kind: "needs-human", reason: "bad file", unreadable: true }), false, "an outcome the board could not read");
  assert.equal(canAutoAnswer(ON, run(), { kind: "checked", reason: "nothing to do" }), false);
  const answered = run({ autoAnswer: { question: "Off the escalation list: which repository?", answer: "agent-org", confidence: 0.95, sources: [], at: 1 } });
  assert.equal(canAutoAnswer(ON, answered, asked()), false, "the same question again wants a person");
});
