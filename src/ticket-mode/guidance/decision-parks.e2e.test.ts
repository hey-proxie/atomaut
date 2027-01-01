import assert from "node:assert/strict";
import { test } from "node:test";

import { answerFixture } from "../pool/fixtures/pool-answer-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { checkoutWith } from "./guidance-checkout.test.support.ts";
import { lists, QUESTION } from "./guidance-memory.test.support.ts";

const KEEPS = checkoutWith(lists(), "keeps");
const STALE = checkoutWith(lists({ "review-by": "2026-10-24" }), "stale");

test("HEY-638: a question under another id of the escalation list parks with a matching decision there, and the run is sent nothing", async () => {
  for (const escalation of ["access", "legal", "outward"]) await assertParked(escalation);
});

/** A question under `escalation` parks, with a decision that asks it there. */
async function assertParked(escalation: string): Promise<void> {
  const made = await asking(KEEPS, { escalation });
  assert.deepEqual([made.prompts().length, made.entry("NBF-1").autoAnswer], [0, undefined], escalation);
}

test("HEY-638: a stale decision parks the run with the file named on its card, and the answerer is not asked", async () => {
  const made = await asking(STALE, { autoAnswer: true });
  assert.deepEqual(made.entry("NBF-1").outcome, { kind: "needs-human", reason: `Off the escalation list: ${QUESTION}\n\nProject decisions not used: \`.atomaut/decisions/lists.md\` (it was to be reviewed by 2026-10-24).` });
  assert.equal(made.prompts().length + made.asked.length, 0);
});

test("HEY-638: an unrelated question parks as it does with no decision", async () => {
  const made = await asking(KEEPS, { question: "Which colour should the button be?", autoAnswer: true });
  assert.deepEqual(made.entry("NBF-1").outcome, { kind: "needs-human", reason: "Off the escalation list: Which colour should the button be?" });
  assert.deepEqual([made.prompts().length, made.asked.length], [0, 1], "POSITIVE CONTROL: the answerer is asked when no decision is about the question");
});

/**
 * A run in the one repository `clone`, ended on `question` under `escalation` and let settle. `autoAnswer` switches the answerer on.
 */
async function asking(clone: string, { question = QUESTION, escalation = undefined as string | undefined, autoAnswer = false } = {}) {
  const asked: string[] = [];
  const answerer = async (prompt: string): Promise<string> => { asked.push(prompt); return "{}"; };
  const made = answerFixture({ clones: { app: clone }, answerer, ...(autoAnswer && { tickets: { autoAnswer } }) });
  await made.endsOn({ kind: "needs-human", reason: question, ...(escalation !== undefined && { escalation }) });
  await poolWorkSettled();
  return { ...made, asked };
}
