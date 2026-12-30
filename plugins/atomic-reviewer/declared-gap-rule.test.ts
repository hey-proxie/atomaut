import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { recordedInputs } from "../../src/review/review-eval/review-inputs.ts";
import type { RecordedCase } from "../../src/review/review-eval/review-inputs.types.ts";
import { contractOf } from "../../src/ticket-mode/brief-text/ticket-lines/done-when.ts";
import { decisionsOf } from "../../src/ticket-mode/decisions/ticket-decisions.ts";
import { CHOSEN_SET_RULE, DECLARED_GAP_FINDING, DECLARED_GAP_RULE, TIME_SPENT_RULE } from "./declared-gap-rule.ts";
import { rereviewWords, reviewWords } from "./prompt.ts";
import { NO_TICKET_LINE } from "./prompt/contract.ts";
import { PLAN_DECISION_RULE } from "./prompt/decisions.ts";

const GATE = "Ready (not a draft) #7 at `h1` has settled green checks and no verdict at that head.";

test("HEY-302: a first review, with and without a brief, and a re-review all carry the declared-gap rule", () => {
  const again = rereviewWords({ number: 7, head: "a1b2c3d4e5f6", pr: "https://github.com/o/r/pull/7", roleFile: "r.md", replies: [], doneWhen: null });
  for (const words of [reviewWords(GATE, { doneWhen: "## Done-when" }), reviewWords(GATE, undefined), again]) assert.ok(words.includes(DECLARED_GAP_RULE));
});

test("HEY-302: the rule compares each stated limit with the ticket's lines, and only the ticket's Decisions allow a gap", () => {
  assert.match(DECLARED_GAP_RULE, /every limit, exception, "does not"/);
  assert.match(DECLARED_GAP_RULE, /Compare each, word for word, with each line of the ticket's Done-when and Acceptance\./);
  assert.match(DECLARED_GAP_RULE, /Only a Decision on the ticket allows a gap, and one headed `Decisions \(the planner, <date>\)` counts like any other\./);
  assert.match(DECLARED_GAP_RULE, /names that line, or the same promise, and states the same exception in the same words; a gap wider than the Decision, or a different one, is still a finding\./);
  assert.match(DECLARED_GAP_RULE, /The ticket's Problem, Wanted and other sections allow none/);
  assert.match(DECLARED_GAP_RULE, /On a ticket with no Done-when or Acceptance section, compare with each line that says what is expected or when it is done\./);
  assert.match(DECLARED_GAP_RULE, /repeated in the `\.acceptance\/` file is read as the Decision narrows it\./);
  assert.match(DECLARED_GAP_RULE, /A decision that is only in the plan, the body's explanation and a reply cannot allow a gap\./);
  assert.match(DECLARED_GAP_RULE, /contradicts it or is `allowed by` a Decision, quoted/);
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
  for (const words of ["Only a Decision on the row allows a gap", "Wanted and other sections allow none", "On a row with no Done-when or Acceptance section", "states the same exception in the same words", "is read as the Decision narrows it", "cannot allow a gap", "allowed by <the Decision, quoted>"]) assert.ok(skill.includes(words), words);
  assert.ok(skill.includes("so is one no branch can meet before merge"));
});

test("HEY-452: an exception tacked onto a sentence about what was done is read as one, by the prompt and by the skill's search", () => {
  const skill = readFileSync(new URL("../../src/skills/row-review/SKILL.md", import.meta.url), "utf8");
  for (const words of [DECLARED_GAP_RULE, skill]) assert.ok(words.includes('A clause with "unless", "except" or "only", and anything "left out" or "skipped", is an exception too'));
  const [, pattern] = /grep -n -i -E "(.+?)"` on the pull request body/.exec(skill) ?? [];
  for (const body of ["It starts first, unless that one's ticket is urgent.", "Also: the predicate leaves out drafts."]) assert.match(body, new RegExp(pattern, "i"));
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

const GAPS = [
  { recorded: "declared-gap-2928", line: "Expected: a Partial ready-pr run with a changes-requested PR is answerable by respond", gap: "the predicate leaves out drafts" },
  { recorded: "declared-gap-2931", line: "a queued round starts before new tickets queued earlier", gap: "unless that one's ticket is urgent" },
];

/** The first review's and the re-review's prompts over the `recorded` case, as the board would brief them, with its Decision when `isDecided`. */
function promptsOf(recorded: string, { isDecided }: RecordedCase): string[] {
  const { row } = recordedInputs(recorded, { isDecided });
  const brief = { doneWhen: contractOf(row.body), decisions: decisionsOf(row.body) ?? undefined };
  return [reviewWords(GATE, brief), rereviewWords({ number: 7, head: "a1b2c3d4e5f6", pr: "https://github.com/o/r/pull/7", roleFile: "r.md", replies: [], ...brief })];
}

for (const { recorded, line, gap } of GAPS) {
  test(`HEY-452: ${recorded}, with its Decision, is put to the reviewer with the line, the Decision and the rule that allows it`, () => {
    assert.ok(recordedInputs(recorded).pull.body.includes(gap), "the recorded body declares the gap");
    const prompts = promptsOf(recorded, { isDecided: true });
    for (const words of prompts) {
      assert.ok(words.includes("## Decisions (the planner, 2026-12-26)\n\n* **Decision:** The plan narrows"));
      assert.ok(words.includes(line) && words.includes(DECLARED_GAP_RULE));
    }
  });

  test(`HEY-452: ${recorded}, without its Decision, reaches the reviewer with no Decision naming the line, so the rule keeps the gap a finding`, () => {
    const prompts = promptsOf(recorded, { isDecided: false });
    for (const words of prompts) {
      assert.ok(!words.includes("The plan narrows") && !words.includes("## Decisions (the planner,"));
      assert.ok(words.includes(DECLARED_GAP_RULE));
    }
  });
}

test("HEY-575: the faults a break check did not choose are no gap and no finding, for the prompt and for the skill alike", () => {
  const skill = readFileSync(new URL("../../src/skills/row-review/SKILL.md", import.meta.url), "utf8");
  assert.equal(CHOSEN_SET_RULE, "Faults that a break check says it did not choose are no declared gap and no finding; a chosen fault that is not caught, or `NOT RUN`, is judged as before.");
  assert.ok(DECLARED_GAP_RULE.includes(CHOSEN_SET_RULE));
  assert.ok(skill.includes(CHOSEN_SET_RULE));
});

test("time spent over the ticket's budget sends nothing back, in the prompt and in the skill, and other limits still do", () => {
  const skill = readFileSync(new URL("../../src/skills/row-review/SKILL.md", import.meta.url), "utf8");
  for (const words of [DECLARED_GAP_RULE, skill]) assert.ok(words.includes(TIME_SPENT_RULE));
  assert.match(TIME_SPENT_RULE, /A limit on anything else, such as captures, money or how long the product itself may take, is judged as before\./);
});
