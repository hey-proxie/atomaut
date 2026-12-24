// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure text and files of the checkout
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recordedInputs } from "../../src/review/review-eval.ts";
import { contractOf } from "../../src/ticket-mode/brief-text/done-when.ts";
import { DECLARED_GAP_FINDING, DECLARED_GAP_RULE } from "./declared-gap-rule.ts";
import { NO_TICKET_LINE, PLAN_DECISION_RULE, rereviewWords, reviewWords } from "./prompt.ts";

const GATE = "Ready (not a draft) #7 at `h1` has settled green checks and no verdict at that head.";

test("HEY-302: a first review, with and without a brief, and a re-review all carry the declared-gap rule", () => {
  const again = rereviewWords({ number: 7, head: "a1b2c3d4e5f6", pr: "https://github.com/o/r/pull/7", roleFile: "r.md", replies: [], doneWhen: null });
  for (const words of [reviewWords(GATE, { doneWhen: "## Done-when" }), reviewWords(GATE, undefined), again]) assert.ok(words.includes(DECLARED_GAP_RULE));
});

test("HEY-302: the rule compares each stated limit with the ticket's lines, and only the ticket's Decisions allow a gap", () => {
  assert.match(DECLARED_GAP_RULE, /every limit, exception, "does not"/);
  assert.match(DECLARED_GAP_RULE, /Compare each, word for word, with each line of the ticket's Done-when and Acceptance\./);
  assert.match(DECLARED_GAP_RULE, /Only the ticket's own Decisions can allow it: a plan's decision, the body's explanation or a reply cannot\./);
  assert.match(DECLARED_GAP_RULE, /A limit that contradicts no line of the ticket is not a finding/);
  assert.match(DECLARED_GAP_RULE, /quote each acceptance line itself, not a paraphrase/);
  assert.match(DECLARED_GAP_RULE, /A line that says "every", "all" or "any" is contradicted by a single exception\./);
  assert.match(DECLARED_GAP_RULE, /Show the comparison in your review, one line per limit/);
  assert.match(DECLARED_GAP_RULE, /So is a line of either section that no branch can meet before merge/);
  assert.match(PLAN_DECISION_RULE, /Nor does a plan decision bind where it contradicts a line of the ticket's Done-when or Acceptance, unless the ticket's Decisions allow it/);
});

test("HEY-302: the row-review skill, which gets no prompt of ours, says the same and quotes the contract line", () => {
  const skill = readFileSync(new URL("../../src/skills/row-review/SKILL.md", import.meta.url), "utf8");
  assert.ok(DECLARED_GAP_RULE.includes(DECLARED_GAP_FINDING));
  assert.ok(skill.includes(DECLARED_GAP_FINDING), "the same key sentence");
  assert.ok(skill.includes("Quote the line itself, word for word, not a paraphrase."));
  assert.ok(skill.includes("one per Acceptance criterion"));
  assert.ok(skill.includes("so is one no branch can meet before merge"));
});

test("HEY-302: the fixture's ticket, which has only an Acceptance section, reaches the reviewer's prompt with its line and the rule", () => {
  const { row } = recordedInputs("declared-gap-2603");
  const words = reviewWords(GATE, { doneWhen: contractOf(row.body) });
  assert.ok(words.includes("still held in every form that is held today"));
  assert.ok(words.includes(DECLARED_GAP_RULE) && !words.includes(NO_TICKET_LINE));
});

test("HEY-302: a long Done-when does not cut the Acceptance that follows it out of the prompt", () => {
  const contract = contractOf(`## Done-when\n\n- ${"x".repeat(9000)}\n\n## Acceptance\n\n- every form is still held`);
  assert.ok(reviewWords(GATE, { doneWhen: contract }).includes("- every form is still held"));
});
