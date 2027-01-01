import assert from "node:assert/strict";
import { test } from "node:test";

import { answerFixture, NOON } from "../pool/fixtures/pool-answer-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { plainCheckout } from "./guidance-checkout.test.support.ts";
import { QUESTION } from "./guidance-memory.test.support.ts";
import { proposalsIn } from "./proposal-store.ts";

test("HEY-638: a run in a repository without `.atomaut/` parks as it did before, and its answer is not proposed", async () => {
  const made = answerFixture({ clones: { app: plainCheckout() } });
  await made.endsOn({ kind: "needs-human", reason: QUESTION });
  await poolWorkSettled();
  assert.deepEqual(made.entry("NBF-1").outcome, { kind: "needs-human", reason: `Off the escalation list: ${QUESTION}` });
  assert.equal(made.prompts().length, 0);
  await made.pool.answer("NBF-1", { answer: "Scroll." });
  assert.deepEqual(await proposalsIn(made.settings.stateDir, NOON), []);
});
