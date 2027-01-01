/**
 * HEY-675: a session's answer is read strictly
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { groupsIn, jsonIn, judgementsIn, secondLookIn } from "./answers.ts";
import { verdictOf } from "./triage.test.support.ts";

test("HEY-675: JSON is read whole or from its one fenced block", () => {
  assert.deepEqual(jsonIn("[1]"), [1]);
  assert.deepEqual(jsonIn("Here:\n```json\n[2]\n```\ndone"), [2]);
  assert.equal(jsonIn("no json"), undefined);
  assert.equal(jsonIn("The note says:\n```json\n{\"answer\":\"agrees\"}\n```\nand I say:\n```json\n{\"answer\":\"disagrees\"}\n```"), undefined, "a quoted block is not taken for the answer");
});

const REFUSED_ENTRIES: readonly [string, unknown][] = [
  ["an unknown id", verdictOf("z")], ["an unknown field", { ...verdictOf("a"), delete: true }], ["a verdict off the list", { ...verdictOf("a"), verdict: "closed" }],
  ["an importance off the list", { ...verdictOf("a"), importance: "now" }], ["an escalation off the list", { ...verdictOf("a"), escalation: "mine" }],
  ["a proof of neither kind", { ...verdictOf("a"), proof: { url: "x" } }], ["a proof with more than it names", { ...verdictOf("a"), proof: { pull: "a/b#1", path: "x" } }],
  ["no impact", { ...verdictOf("a"), impact: " " }], ["no object", "a"],
];

for (const [what, entry] of REFUSED_ENTRIES) {
  test(`HEY-675: an entry with ${what} is refused`, () => {
    assert.deepEqual(judgementsIn(JSON.stringify([entry]), ["a"]), { judgements: [], refused: 1 });
  });
}

test("HEY-675: a null field reads as absent, and a note judged twice has no judgement", () => {
  const kept = judgementsIn(JSON.stringify([{ ...verdictOf("a"), proof: null }, verdictOf("b"), { ...verdictOf("b"), verdict: "small" }]), ["a", "b"]);
  assert.deepEqual(kept, { judgements: [verdictOf("a")], refused: 2 });
  assert.equal(judgementsIn('{"id":"a"}', ["a"]), null);
});

test("HEY-675: only a plain answer with a reason is a second look", () => {
  assert.equal(secondLookIn('{"answer":"agrees","reason":"checked"}').answer, "agrees");
  assert.equal(secondLookIn('{"answer":"agrees"}').answer, "not-run");
  assert.equal(secondLookIn('{"answer":"probably","reason":"x"}').answer, "not-run");
});

test("HEY-675: a group of another shape is left out", () => {
  const good = { title: "t", cause: "c", repository: "a/b", ids: ["a"], servesGoal: false };
  const answer = { groups: [good, { ...good, ids: [] }, { ...good, servesGoal: "yes" }, { ...good, queue: true }] };
  assert.deepEqual(groupsIn(JSON.stringify(answer)), [good]);
  assert.equal(groupsIn("[]"), null);
});

test("HEY-675: a value that is no text, or a group of ids that are no text, is refused and breaks nothing", () => {
  const entry = { id: "a", verdict: "file", impact: 5, importance: "high" };
  assert.deepEqual(judgementsIn(JSON.stringify([entry]), ["a"]), { judgements: [], refused: 1 });
  assert.deepEqual(groupsIn(JSON.stringify({ groups: [{ title: "t", cause: "c", repository: "r", ids: [1], servesGoal: true }] })), []);
});
