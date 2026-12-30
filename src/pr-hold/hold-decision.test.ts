/** Tests of `hold-decision.ts`. */
import assert from "node:assert/strict";
import test from "node:test";

import { holdDecision } from "./hold-decision.ts";

test("an unheld PR is taken, and says it was unheld", () => {
  const decision = holdDecision({ holders: [], session: "worker-capture", steal: false });
  assert.equal(decision.act, true);
  assert.equal(decision.code, 0);
  assert.match(decision.message, /unheld/);
});

test("a PR you already hold is a NO-OP, not a second take", () => {
  const decision = holdDecision({ holders: ["worker-capture"], session: "worker-capture", steal: false });
  assert.equal(decision.act, false);
  assert.equal(decision.code, 0, "already holding it is success, not refusal");
  assert.match(decision.message, /already hold it/);
});

test("a PR somebody else holds is REFUSED, and the holder is named", () => {
  const decision = holdDecision({ holders: ["dispatcher"], session: "worker-capture", steal: false });
  assert.equal(decision.act, false);
  assert.equal(decision.code, 1);
  assert.match(decision.message, /dispatcher holds it/,
    "'refused' and 'refused, dispatcher holds it' are different instructions");
  assert.match(decision.message, /--steal/, "and it must name the way through, or it reads as a dead end");
});

test("--steal acts, and SAYS WHOSE hold it took — the whole point of not being silent", () => {
  const decision = holdDecision({ holders: ["dispatcher"], session: "worker-capture", steal: true });
  assert.equal(decision.act, true);
  assert.match(decision.message, /STEALING from dispatcher/,
    "a bypass that does not name who it displaced is a bypass nobody can audit");
});

test("a PR held by me AND somebody else is still a collision", () => {
  const decision = holdDecision({ holders: ["worker-capture", "dispatcher"], session: "worker-capture", steal: false });
  assert.equal(decision.act, false);
  assert.equal(decision.code, 1);
  assert.match(decision.message, /dispatcher/);
});

test("a steal NAMES who it displaces, so the caller can actually remove them", () => {
  const decision = holdDecision({ holders: ["dispatcher"], session: "worker-capture", steal: true });
  assert.equal(decision.act, true);
  assert.deepEqual(decision.displaces, ["dispatcher"],
    "printing 'STEALING from X' while displacing nobody is how #268 left two holders on one PR");
});

test("a steal from SEVERAL holders displaces all of them", () => {
  const decision = holdDecision({ holders: ["dispatcher", "worker-judge"], session: "worker-capture", steal: true });
  assert.deepEqual(decision.displaces, ["dispatcher", "worker-judge"]);
});

test("taking an UNHELD PR displaces nobody — no spurious removals", () => {
  assert.deepEqual(holdDecision({ holders: [], session: "worker-capture", steal: false }).displaces, []);
});

test("a REFUSED take displaces nobody, however many hold it", () => {
  const decision = holdDecision({ holders: ["dispatcher"], session: "worker-capture", steal: false });
  assert.equal(decision.act, false);
  assert.deepEqual(decision.displaces, []);
});

test("your own label is never in `displaces` — re-stealing must not remove yourself", () => {
  const decision = holdDecision({ holders: ["worker-capture", "dispatcher"], session: "worker-capture", steal: true });
  assert.deepEqual(decision.displaces, ["dispatcher"],
    "removing your own label as part of taking the hold would end with the PR unheld");
});
