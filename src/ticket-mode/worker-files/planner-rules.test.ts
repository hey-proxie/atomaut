/** The rules a planner is briefed with: After-merge moves, blocked-by sections, the Paths and step sections of a plan, and the decisions it takes itself. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AFTER_MERGE_CHECKS_RULE } from "../after-merge/plan-section/format.ts";
import { ESCALATION_RULE } from "../decisions/escalation.ts";
import { BLOCKED_BY_RULE } from "../plan-claims/plan-blockers.ts";
import { MOVE_RULE } from "../pool-ticket-text/after-merge-move.ts";
import { clones, ticket } from "./brief-fixture.ts";
import { batchPlanBriefText, briefText, planBriefText, publishBriefText } from "./worker-files.ts";

test("A11-275: both planner briefs tell the planner to move a Before-merge line that needs a release, a person's machine or anything unreachable to After merge, and the worker's brief does not", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { a: "/a" }, worktreeCommand: "wt", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assertMovesToAfterMerge(brief);
  }
  assert.ok(!work.includes(MOVE_RULE), "a worker is briefed with the ticket the board already rewrote");
});

function assertMovesToAfterMerge(brief: string): void {
  assert.ok(brief.includes(MOVE_RULE), "the rule, whole");
  assert.match(brief, /needs a published release, a person's own machine, or anything else a worker cannot reach cannot be met before merge/);
  assert.match(brief, /`## Moved to After merge`, one bullet per line/);
}

test("A11-277: both planner briefs tell the planner to name each After-merge line's runner in a `## After-merge checks` section, and the worker's brief does not", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { a: "/a" }, worktreeCommand: "wt", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assert.ok(brief.includes(AFTER_MERGE_CHECKS_RULE), "the rule, whole");
    assert.match(brief, /list them in a plan section `## After-merge checks`, one bullet per line/);
  }
  assert.ok(!work.includes(AFTER_MERGE_CHECKS_RULE), "a worker is briefed with the plan the rule shaped");
});

/** The worker's brief, the single planner's and the batch planner's, built over the same minimal ticket. */
function rulesBriefs() {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { a: "/a" }, worktreeCommand: "wt", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  return { work, plan, batch };
}

test("A11-272: the single planner's brief tells it to write a `## Blocked by` section with a `Blocked-by: <KEY>` line for each ticket a step needs; the batch planner's, which orders in order.json, and the worker's do not", () => {
  const { work, plan, batch } = rulesBriefs();
  assert.ok(plan.includes(BLOCKED_BY_RULE), "the rule, whole");
  assert.match(plan, /the plan has a section `## Blocked by`, placed before `## Paths`, with one line `Blocked-by: <KEY>` for each such ticket, the key alone on the line/);
  assert.match(plan, /a `Blocked-by:` line anywhere else in the plan is not read/);
  assert.ok(!batch.includes(BLOCKED_BY_RULE), "the board records a batch's order from order.json and reads no such section, so the batch planner is not told it will");
  assert.ok(!work.includes(BLOCKED_BY_RULE), "a worker is briefed with the plan the rule shaped");
});

test("A11-171: a batch's brief tells its planner that a person may answer in the terminal, and to swap an answered ticket's QUESTION.md for its plan files", () => {
  const brief = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  assert.ok(brief.includes("A person may answer you here after a `needs-human` outcome, and after a `planned` one that leaves a `QUESTION.md`: the board keeps this terminal open for them."));
  assert.ok(brief.includes("once a person answers a ticket's question, replace that ticket's `QUESTION.md` with its plan files, and write the outcome file again as the last thing you do."));
});

test("A11-77: a batch's brief teaches the wait field: stacking for code that builds on the blocker's diff, merged for work that needs its change live", () => {
  const brief = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  for (const part of ["With no `wait`, a ticket starts once the branch of the ticket in its `after` is pushed, when both land in the same repository",
    "With more than one of them unfinished, it waits until one is left.", "With `\"wait\": \"merged\"` it waits until that ticket has merged.",
    "A ticket in another repository is always waited for until it merges.", "and its worker starts only once they are done, or, where it stacks on one, on that one's branch."]) {
    assert.ok(brief.includes(part), part);
  }
});

test("a single planning run's brief fills {keys} with its one ticket, so a batch planner's instruction plans a ticket alone as before", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "unattended: plan {keys} into {dir}" });
  assert.ok(plan.includes("unattended: plan NBF-1270 into /d/plan"));
});

test("A11-125: both planner briefs ask for the ## Paths section alone, and name the repositories its prefix may be", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a", b: "/b" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a", b: "/b" }, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assert.equal(brief.includes("## Region"), false, "no Region section is asked for: the Paths section is the one");
    assert.ok(brief.includes("`<repo>` is one of the repository names above"), "each path is prefixed with one of the repositories named above");
  }
});

test("both planning briefs say a ticket that is only a parent gets a plan saying so, which suggests queueing its children instead", () => {
  const single = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/r", planDir: "/r/plan", clones, run: "plan {keys} into {dir}" });
  for (const brief of [single, batch]) {
    assert.ok(brief.includes("A ticket that is only a parent, an epic whose work is all in the tickets under it, gets no plan for a run of its own."));
    assert.ok(brief.includes("names the child tickets that hold its work, and suggests the person queues those children instead of a run on it."));
  }
});

test("A11-70: a batch's brief names the host file's clones keys as the only repositories order.json may name, or null", () => {
  const brief = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan",
    clones: { a11ign: "/repos/a11y-witness", "agent-org": "/repos/agent-org" }, run: "plan {keys} into {dir}" });
  for (const part of ["It must be exactly one of these names, which are the host file's `clones` keys: `a11ign`, `agent-org`.", "or `null` for a ticket with a question",
    "A name is not the folder its checkout sits in", "the board refuses any other name"]) {
    assert.ok(brief.includes(part), part);
  }
});

test("A11-117: both planner briefs tell the planner not to list the scaffolding, which the board ignores and a pull request needs whatever the plan says", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assert.ok(brief.includes("Do not list `.acceptance/` or `.changeset/`: the board ignores them, and a pull request needs them whatever the plan says."));
  }
});

test("A11-82: both planner briefs tell the planner the ## Paths section, and a batch's brief also tells it to order a ticket after another only when it needs that ticket's code or both change one file (A11-212)", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assertPathsSection(brief);
  }
  assert.match(batch, /Order a ticket after another only when it needs that ticket's code, or both must change the same file\. Tickets whose paths do not overlap get no `after` and run side by side/);
  assert.equal(plan.includes("order.json"), false, "a ticket planned alone writes no order");
});

function assertPathsSection(brief: string): void {
  assert.ok(brief.includes("Each plan file ends with a `## Paths` section listing every file or directory its work will change"), "the section");
  assert.ok(brief.includes("`- `<repo>:<path>``"), "its bullet form");
  assert.ok(brief.includes("That one section is what the board's overlap wait and `pr:open` both read"));
}

test("A11-257: both planners decide everything off the escalation list themselves, take the option they would have recommended, and no longer stop for a behaviour grill", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assertDecidesItself(brief);
  }
  assert.match(batch, /or a `QUESTION\.md` when its plan needs an item of the escalation list/);
  for (const brief of [plan, batch]) assert.match(brief, /A decision of the ticket's that your plan cannot follow is the `contradicts` item: stop with a `QUESTION\.md` that starts `\*\*Escalation:\*\* contradicts`/);
});

function assertDecidesItself(brief: string): void {
  assert.ok(brief.includes(ESCALATION_RULE), "the planner reads the one list");
  for (const said of [/You decide everything that is not on the list yourself, from the boards, the code, the ADRs and the ticket's Decisions/, /Where you would have recommended an option, take it\./,
    /A `QUESTION\.md` is written only for an item on the list, and starts with `\*\*Escalation:\*\* <id>`; the plan check refuses one that does not\./, /a `Product:` bullet is no defect/,
    /the plan carries the line `\*\*Behaviour:\*\* settled by the planner`, followed by each behaviour decision with its reason/]) assert.match(brief, said);
  for (const gone of ["the behaviour grill is needed", "ends that ticket in its `QUESTION.md`, with no plan", "a `Product:` bullet is a defect"]) {
    assert.equal(brief.includes(gone), false, `the old wording is gone: ${gone}`);
  }
}

test("A11-175: both planner briefs tell the planner to give each step of a numbered plan a `### Step <N> of <M>` section that ends with that step's own paths, and keep ## Paths complete", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assertStepSectionsKept(brief);
  }
});

function assertStepSectionsKept(brief: string): void {
  assert.ok(brief.includes("A plan delivered in numbered steps, one pull request each, gives each step a `### Step <N> of <M>: <title>` section that ends with that step's own `- `<repo>:<path>`` bullets"));
  assert.ok(brief.includes("the board holds only the current step's paths and its open pull requests' files, and gives a reviewer that step's section"));
  assert.ok(brief.includes("`## Paths` still lists every path of every step, because a pull request that finishes the ticket is checked against it; a step's pull request is checked against that step's own paths."));
}

test("the planner's and the publisher's instructions take each value as written, with its dollar signs and its braces", () => {
  const odd = "$$5 $& $' {dir}";
  const planned = { ...ticket, key: odd };
  const shared = { planDir: "/d/plan", clones: { a: "/a" } };
  const plan = planBriefText({ ...shared, ticket: planned, ticketDir: "/d", attachments: [], run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ ...shared, tickets: [{ ticket: planned, attachments: [], parent: null }], runDir: "/d", run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) assert.ok(brief.includes(`plan ${odd} into /d/plan`));
  const publish = publishBriefText({ dir: "/d", prs: [{ repo: "acme/widgets", url: odd }], run: "announce {prs} in {dir}" });
  assert.ok(publish.includes(`announce ${odd} in /d`));
});
