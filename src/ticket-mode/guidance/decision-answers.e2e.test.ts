import assert from "node:assert/strict";
import { test } from "node:test";

import { answerFixture, NOON } from "../pool/fixtures/pool-answer-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { checkoutWith } from "./guidance-checkout.test.support.ts";
import { lists, QUESTION } from "./guidance-memory.test.support.ts";
import { proposalsIn } from "./proposal-store.ts";

const KEEPS = checkoutWith(lists(), "keeps");

test("HEY-638: a repeated question is answered from the accepted decision, marked automatic on the ticket, and a person overrules it", async () => {
  const made = await asking();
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
  const made = await asking({ description });
  assert.deepEqual([made.prompts().length, made.entry("NBF-1").autoAnswer], [0, undefined]);
});

/** A run in the repository that keeps the decision, ended on the question and let settle. `description` is the ticket's text. */
async function asking({ description = "" } = {}) {
  const made = answerFixture({ clones: { app: KEEPS }, description });
  await made.endsOn({ kind: "needs-human", reason: QUESTION });
  await poolWorkSettled();
  return made;
}
