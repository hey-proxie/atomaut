import assert from "node:assert/strict";
import { test } from "node:test";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { batchPlanBriefText, briefText, planBriefText, reviewBriefText } from "../worker-files/worker-files.ts";
import { LIVE_CHECK_RULE, PLANNER_SCOPE_RULE, SCOPE_RULE } from "./brief-scope.ts";

const ticket = { key: "A11-1", title: "The view is slow", description: "Make it fast.", url: "https://linear.app/x/issue/A11-1", branch: "a11-1", status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 1 } as Ticket;
const clones = { "agent-org": "/work/agent-org" };

test("the worker and the review round quote the scope rule and the live-check rule", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "pr:open" });
  const round = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: [{ repo: "a/b", url: "https://github.com/a/b/pull/1" }], resumed: true });
  for (const [who, text] of [["the worker", work], ["the review round", round]] as const) {
    assert.ok(text.includes(SCOPE_RULE), `${who} quotes the scope rule`);
    assert.ok(text.includes(LIVE_CHECK_RULE), `${who} quotes the live-check rule`);
  }
});

test("both planners quote the planner's scope rule", () => {
  const single = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones, run: "plan {keys} into {dir}" });
  for (const [who, text] of [["the single planner", single], ["the batch planner", batch]] as const) assert.ok(text.includes(PLANNER_SCOPE_RULE), `${who} quotes it`);
});

test("the outcome beats the out-of-scope list, and a moved cost is not a fix", () => {
  assert.match(SCOPE_RULE, /If something the ticket calls out of scope stops the outcome being met, the outcome wins: treat it as in scope/);
  assert.match(SCOPE_RULE, /A note under "Decisions made without a person" alone is not enough\./);
  assert.match(SCOPE_RULE, /this never reaches past the escalation list: a change that falls on it still stops for a person/);
  assert.match(SCOPE_RULE, /A cost that moves to another step of the journey, such as from opening a page to its first click, has not been removed, and the outcome is not met\./);
  assert.match(PLANNER_SCOPE_RULE, /It never names code the ticket's outcome depends on/);
  assert.match(LIVE_CHECK_RULE, /A live check counts only if it could have failed\./);
});

test("A11-554: a problem outside the package is searched for, written to found-on-path.json for the board to file, and still named in the body", () => {
  assert.match(SCOPE_RULE, /Search the open tickets first/);
  assert.match(SCOPE_RULE, /write it to `found-on-path\.json` in your ticket's folder, beside `outcome\.json`: an array of at most 3 objects/);
  assert.match(SCOPE_RULE, /"existing": "<KEY>" \| null, "escalation": "<id>" \| null/);
  assert.match(SCOPE_RULE, /you never call a tracker write tool/);
  assert.match(SCOPE_RULE, /name it under `## Found on the path` in the pull request body[^\n]*"filed through found-on-path\.json"/);
});

test("HEY-265: a worker is asked to mark each finding with one of the four severities, and may name the step it waits on", () => {
  assert.match(SCOPE_RULE, /"severity": "defect" \| "silent-failure" \| "follow-up" \| "docs"/);
  assert.match(SCOPE_RULE, /Mark each finding with its `severity`, since the board files the most serious first/);
  assert.match(SCOPE_RULE, /`"step": \{ "after": "<pull request URL>", "needs": "merged" \| "installed" \}`/);
});

test("the rules name no organisation of their own: atomaut is public", () => {
  for (const text of [SCOPE_RULE, LIVE_CHECK_RULE, PLANNER_SCOPE_RULE]) assert.ok(!/a11ign|chairman|netbox|linear\.app|slack/i.test(text), text);
});

test("HEY-302: the scope rule says a known gap against the acceptance is fixed or asked about, never only declared, and the planner's how a plan names a line it narrows", () => {
  assert.match(SCOPE_RULE, /compare every limit, exception or "does not" its body states with each line of the ticket's Done-when and Acceptance\. A known gap against a line is fixed\./);
  assert.match(SCOPE_RULE, /If it cannot be fixed, ask before the change goes up: a `working` outcome with a `session` wait and `"escalation": "contradicts"`/);
  assert.match(SCOPE_RULE, /It is never only declared: not at the top of the body, not under "Decisions made without a person", and not because the plan decided it\./);
  assert.match(PLANNER_SCOPE_RULE, /A plan narrows a line of the ticket's Done-when or Acceptance only by naming it in a plan section `## Narrowed lines`/);
  assert.match(PLANNER_SCOPE_RULE, /`- Reads: <[^`]*>` and `- Why: <the reason>`, each one line of at most 400 characters/);
  assert.match(PLANNER_SCOPE_RULE, /gives up what the ticket is for, or that goes against the ticket's Decisions, still stops with the `contradicts` item/);
  assert.match(SCOPE_RULE, /A gap that a Decision on the ticket allows, in the same words, is not asked about again: quote that Decision in the body\./);
  assert.match(SCOPE_RULE, /the decision line you propose, to be recorded with `add_decision`/);
  assert.match(SCOPE_RULE, /In a round whose outcomes include no `working`, end `needs-human`/);
  assert.match(SCOPE_RULE, /nor is an After-merge line or one no branch can meet before merge\. A behaviour you could not check live is not a gap either/);
});

test("HEY-318: a worker is asked to say which repository each finding is in", () => {
  assert.match(SCOPE_RULE, /"repository": "<owner\/name>" \}/);
  assert.match(SCOPE_RULE, /Always give `repository`: the repository the fault is in, which may not be the one you work in/);
});

test("HEY-523: the findings instruction asks for single on a finding with no rule, seen on one page or in one reading only", () => {
  assert.match(SCOPE_RULE, /When the finding names no rule that is broken and you saw it on one page only, or in one reading only, add `"single": "page"` or `"single": "reading"`: the board then keeps it for a person and does not file it\./);
});
