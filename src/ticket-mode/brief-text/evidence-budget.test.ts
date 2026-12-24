// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure builders over text; nothing is read or spawned
/** HEY-114: the worker's, the review round's and both planners' briefs carry the evidence time budget. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EVIDENCE_BUDGET_MINUTES, EVIDENCE_BUDGET_RULE, PLANNER_EVIDENCE_BUDGET_RULE } from "./evidence-budget.ts";
import { batchPlanBriefText, briefText, planBriefText, reviewBriefText } from "../worker-files/worker-files.ts";
import type { Ticket } from "../ticket-source/source.ts";

const ticket = { key: "A11-1", title: "The view is slow", description: "Make it fast.", url: "https://linear.app/x/issue/A11-1", branch: "a11-1", status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 1 } as Ticket;
const clones = { "agent-org": "/work/agent-org" };

test("HEY-114: the worker's brief and the review round's brief carry the evidence budget", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "pr:open" });
  const round = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: [{ repo: "a/b", url: "https://github.com/a/b/pull/1" }], resumed: true });
  for (const [who, text] of [["the worker", work], ["the review round", round]] as const) {
    assert.ok(text.includes(EVIDENCE_BUDGET_RULE), `${who} quotes the rule`);
    for (const words of ["45 minutes", "a stop rule", "in parallel", "in CI", "the `reason` of the `working` outcome", "a maximum, not a minimum"]) assert.ok(text.includes(words), `${who} says "${words}"`);
  }
});

test("HEY-114: both planners carry the planner's evidence budget", () => {
  const single = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones, run: "plan {keys} into {dir}" });
  for (const [who, text] of [["the single planner", single], ["the batch planner", batch]] as const) {
    assert.ok(text.includes(PLANNER_EVIDENCE_BUDGET_RULE), `${who} quotes the rule`);
    for (const words of ["45 minutes", "the stop rule", "in parallel", "in CI", "a maximum, not a minimum"]) assert.ok(text.includes(words), `${who} says "${words}"`);
  }
});

test("HEY-114: the minutes come from one constant, and the rules name no organisation of their own: atomaut is public", () => {
  assert.equal(EVIDENCE_BUDGET_MINUTES, 45);
  for (const text of [EVIDENCE_BUDGET_RULE, PLANNER_EVIDENCE_BUDGET_RULE]) {
    assert.ok(text.includes(`${EVIDENCE_BUDGET_MINUTES} minutes`));
    assert.ok(!/a11ign|chairman|netbox|linear\.app|slack/i.test(text), text);
  }
});
