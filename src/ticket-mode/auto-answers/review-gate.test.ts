import assert from "node:assert/strict";
import { test } from "node:test";

import { planDecisionIn } from "./review-gate.ts";

const quoting = (span: string) => ({ reading2: "r", quoted: [span] });

const CURLY = String.fromCodePoint(0x20_19);

test("HEY-52: a quoted span names a plan decision from 25 characters, whichever apostrophe either side writes", () => {
  const exact = "abcde fghij klmno pqrstuv";
  assert.equal(exact.length, 25);
  const shorter = quoting(exact.slice(1));
  assert.equal(planDecisionIn(`- ${exact} and more`, quoting(exact)), exact);
  assert.equal(planDecisionIn(`- ${exact} and more`, shorter), null);
  const typed = "the board's queue keeps its order";
  const plan = `- the board${CURLY}s queue keeps its order`;
  assert.equal(planDecisionIn(plan, quoting(typed)), typed);
});
