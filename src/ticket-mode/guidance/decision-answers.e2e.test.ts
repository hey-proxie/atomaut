import assert from "node:assert/strict";
import { test } from "node:test";

import { ESCALATION_IDS } from "../decisions/escalation.ts";
import { answerFixture, NOON } from "../pool/fixtures/pool-answer-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { checkoutWith } from "./guidance-checkout.test.support.ts";
import { lists, QUESTION } from "./guidance-memory.test.support.ts";
import { proposalsIn } from "./proposal-store.ts";

const KEEPS = checkoutWith(lists(), "keeps");
const STALE = checkoutWith(lists({ "review-by": "2026-10-24" }), "stale");

test("HEY-638: a repeated question is answered from the accepted decision, marked automatic on the ticket, and a person overrules it", async () => {
  const made = await asking(KEEPS);
  assert.equal(made.entry("NBF-1").autoAnswer?.answer, "Decision:\n\nPage it.");
  assert.equal(made.prompts().length, 1);
  assert.match(made.held.description, /## Decisions \(automatic answer, [\s\S]*Page it\.[\s\S]*from an accepted project decision\. No person has seen it\. Sources: project decision D-lists \(\.atomaut\/decisions\/lists\.md/);
  await made.pool.answer("NBF-1", { answer: "Scroll this one." });
  assert.notEqual(made.entry("NBF-1").autoAnswer?.overruledAt, undefined);
  const [proposed] = await proposalsIn(made.settings.stateDir, NOON);
  assert.deepEqual([proposed.question, proposed.answer, proposed.supersedes], [QUESTION, "Scroll this one.", ["D-lists"]]);
});

test("HEY-638: a question the ticket's own Decisions answer is not answered from a project decision", async () => {
  const description = `## Decisions (Dana, 2026-10-01)\n\n* **Question:** ${QUESTION}\n* **Answer:** Scroll.\n`;
  const made = await asking(KEEPS, { description });
  assert.deepEqual([made.prompts().length, made.entry("NBF-1").autoAnswer], [0, undefined]);
});

test("HEY-638: every other id of the escalation list parks with a matching decision there, and the run is sent nothing", async () => {
  const barred = ESCALATION_IDS.filter((id) => id !== "reserved");
  for (const escalation of barred) await assertParked(escalation);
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
  const made = await asking(KEEPS, { question: "Which colour should the button be?" });
  assert.deepEqual(made.entry("NBF-1").outcome, { kind: "needs-human", reason: "Off the escalation list: Which colour should the button be?" });
  assert.equal(made.prompts().length, 0);
});

/**
 * A run in the one repository `clone`, ended on `question` under `escalation` and let settle. `autoAnswer` switches the answerer on, and `description` is the ticket's text.
 */
async function asking(clone: string, { question = QUESTION, escalation = undefined as string | undefined, autoAnswer = false, description = "" } = {}) {
  const asked: string[] = [];
  const answerer = async (prompt: string): Promise<string> => { asked.push(prompt); return "{}"; };
  const made = answerFixture({ clones: { app: clone }, answerer, description, ...(autoAnswer && { tickets: { autoAnswer } }) });
  await made.endsOn({ kind: "needs-human", reason: question, ...(escalation !== undefined && { escalation }) });
  await poolWorkSettled();
  return { ...made, asked };
}
