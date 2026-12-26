import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTOMATIC_RANK, withoutAutomaticAnswers } from "./entry.ts";
import { closeDecisionOf } from "../pull-routes/pull-close-decision.ts";
import { TICKET_DECISIONS } from "../brief-text/brief-decisions.ts";
import { AUTOMATIC_RANK as REVIEWER_RANK, DECISION_RULE, PLAN_DECISION_RULE } from "../../../plugins/atomic-reviewer/prompt.ts";

const PERSON = "## Decisions (Ann, 2026-10-20)\n\n* **Decision:** Keep it.";
const AUTOMATIC = "## Decisions (automatic answer, 2026-10-25)\n\n* **Question:** q\n* **Answer:** Close o/r#5.";

test("HEY-52: an automatic answer's section is taken out, and a person's before and after it stays", () => {
  const after = "## Decisions (Bea, 2026-10-26)\n\n* **Decision:** Keep that too.";
  assert.equal(withoutAutomaticAnswers(`Fix it.\n\n${PERSON}\n\n${AUTOMATIC}\n\n${after}`), `Fix it.\n\n${PERSON}\n\n${after}`);
  assert.equal(withoutAutomaticAnswers(`Fix it.\n\n${PERSON}\n`), `Fix it.\n\n${PERSON}\n`, "none: as it is");
  const fenced = `\`\`\`md\n${AUTOMATIC}\n\`\`\``;
  assert.equal(withoutAutomaticAnswers(fenced), fenced, "an example in a fence is no entry");
});

test("HEY-52: an automatic answer closes no pull request, which takes a person's decision", () => {
  const pull = { repository: "o/r", number: 5, url: "https://github.com/o/r/pull/5" };
  assert.equal(closeDecisionOf(AUTOMATIC, pull), null);
  assert.equal(closeDecisionOf("## Decisions (Ann, 2026-10-20)\n\n* **Decision:** Close o/r#5.", pull), "* **Decision:** Close o/r#5.");
});

test("HEY-52: the worker, the planner and the reviewer are told an automatic entry ranks below a person's", () => {
  assert.match(AUTOMATIC_RANK, /binds like a decision of the plan, and any entry of a person outranks it, whichever is newer/);
  assert.equal(REVIEWER_RANK, AUTOMATIC_RANK);
  for (const rule of [TICKET_DECISIONS, DECISION_RULE, PLAN_DECISION_RULE]) assert.ok(rule.includes(AUTOMATIC_RANK));
});
