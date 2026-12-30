/** @file What the reviewer is told of the step it judges (HEY-323): one part of a step, and the steps already merged, in a first review and a re-review. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { ReviewStep } from "../../src/plugins/contracts/reviewer.types.ts";
import { rereviewWords, reviewWords } from "./prompt.ts";
import { NO_SECTION_LINE, PART_NO_SECTION_LINE } from "./prompt/plan-step.ts";

const GATE = "The gate's words.";
const DONE_WHEN = "- the report is written";
const SECTION = "### Step 4 of 4: the report";
const REPLY = [{ author: "worker-bot", url: "https://github.com/o/r/pull/7#c1", text: "Read it again." }];
const PART = { step: 4, of: 4, section: SECTION, part: true as const, merged: [{ step: 3, prs: ["https://github.com/o/r/pull/224"] }] };
const MERGED_WORDS = "- step 3 of 4: https://github.com/o/r/pull/224\n\nThese steps have merged; their work is not owed by this pull request, and its absence from this diff is not a finding.";
const firstAndAgain = (step: ReviewStep): string[] => [reviewWords(GATE, { doneWhen: DONE_WHEN, step }),
  rereviewWords({ number: 7, head: "a1b2c3d4e5f6", pr: "u", roleFile: "r.md", replies: REPLY, doneWhen: DONE_WHEN, step })];

function assertToldOfPart(words: string): void {
  assert.ok(words.includes("This pull request is one part of step 4 of 4 of its ticket's plan"));
  assert.ok(words.includes("Do not block it for work of step 4 that the body leaves to another part. Work the body claims and the diff lacks is still a finding."));
  assert.ok(words.includes(`The plan's section for step 4:\n\n${SECTION}`));
  assert.ok(words.includes(MERGED_WORDS));
  assert.ok(words.includes(`The ticket's Done-when, as the ticket states it:\n\n${DONE_WHEN}\n\nIt is owed by the pull request that closes the ticket and not by this one.`));
  assert.ok(!words.includes("for the last step"), "a part of the last step is not held to the Done-when");
}

test("HEY-323: one part of a step is judged as a part, told the merged steps are not owed, and the Done-when is the closing pull request's", () => {
  const [first, again] = firstAndAgain(PART);
  assertToldOfPart(first);
  assertToldOfPart(again);
  const unplanned = reviewWords(GATE, { doneWhen: null, step: { ...PART, section: null } });
  assert.ok(unplanned.includes(PART_NO_SECTION_LINE) && !unplanned.includes(NO_SECTION_LINE), "a part is not sent to its Partial: line, which names another step");
});

function assertToldOfStepAndMerged(words: string): void {
  assert.ok(words.includes("This pull request is step 4 of 4 of its ticket's plan. Review it against that step and not against the whole ticket."));
  assert.ok(words.includes(MERGED_WORDS));
  assert.ok(words.includes("for the last step (step 4 of 4)"));
}

test("HEY-323: an ordinary step keeps its words and also lists the merged steps", () => {
  const [first, again] = firstAndAgain({ step: 4, of: 4, section: SECTION, merged: PART.merged });
  assertToldOfStepAndMerged(first);
  assertToldOfStepAndMerged(again);
});
