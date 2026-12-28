/** What a planner is given about its tickets: the batch's tickets, their blockers and what those found, a re-plan, the ticket text as read, and the repositories not cloned yet. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Blocker, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { diffText } from "../brief-text/brief-ticket-text.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { BLOCKERS, clones, FINDING, OPEN_PULL, READ, READ_LINE, ticket, UNREAD_PULL } from "./brief-fixture.ts";
import { batchPlanBriefText, planBriefText } from "./worker-files.ts";

test("a batch's brief lists every ticket with its files and parent, fills {keys} and {dir}, and states the folder-per-ticket and order.json contract", () => {
  const other = { ...ticket, key: "NBF-1271", title: "Toast on refresh", description: "## Acceptance\nA toast shows.", url: "https://linear.app/x/issue/NBF-1271", parent: null } as Ticket;
  const parent = { ticket: { ...ticket, key: "NBF-1200", title: "Refresh epic", description: "Every refresh tells the person.", url: "https://linear.app/x/issue/NBF-1200" } as Ticket,
    attachments: ["/state/tickets/NBF-1270/parent/attachment-1-NBF-1200-0001-plan-epic.md"] };
  const brief = batchPlanBriefText({
    tickets: [{ ticket, attachments: ["/state/tickets/NBF-1270/attachment-1.png"], parent }, { ticket: other, attachments: [], parent: null }],
    runDir: "/state/tickets/batches/b1-0", planDir: "/state/tickets/batches/b1-0/plan", clones, run: "Run the planner: unattended: plan {keys} into {dir}",
    notes: "Use dev:atomic.", connectors: ["^mcp__claude_ai_Linear__get_"],
  });
  assert.match(brief, /^# Plan 2 tickets together: NBF-1270, NBF-1271\n/);
  assert.ok(brief.includes("Run the planner: unattended: plan NBF-1270, NBF-1271 into /state/tickets/batches/b1-0/plan"), "the keys comma-and-space separated, and the run's one folder");
  for (const part of ["## NBF-1270: Refresh Data gives no feedback\n\nhttps://linear.app/x/issue/NBF-1270\n\n> Clicking does nothing visible.",
    "- `/state/tickets/NBF-1270/attachment-1.png`", "### NBF-1270 is part of NBF-1200: Refresh epic", "> Every refresh tells the person.",
    "- `/state/tickets/NBF-1270/parent/attachment-1-NBF-1200-0001-plan-epic.md`", "## NBF-1271: Toast on refresh", "> ## Acceptance\n> A toast shows.",
    "### Files from NBF-1271\n\nNone.", "- `nbl-ui-netbox` at `/work/nbl-ui-netbox`", "## On this machine\n\nUse dev:atomic.", "## Connectors"]) {
    assert.ok(brief.includes(part), part);
  }
  assert.equal(brief.includes("NBF-1271 is part of"), false, "a ticket with no parent has no parent section");
  for (const part of ["`/state/tickets/batches/b1-0/plan/<KEY>/`", "a `QUESTION.md`", "`/state/tickets/batches/b1-0/plan/order.json`",
    "{ \"<KEY>\": { \"repo\": \"<repository>\", \"after\": [\"<KEY>\", ...], \"wait\": \"merged\" } }", "or `null` for a ticket with a question", "never the ticket itself, and make no cycle",
    "A question about one ticket does not stop the others", "Write `/state/tickets/batches/b1-0/outcome.json` as the last thing you do, after every plan, question and `order.json`",
    "{ \"kind\": \"planned\" }", "change no code"]) {
    assert.ok(brief.includes(part), part);
  }
});

test("the planning brief, single and batch, carries the ticket as read at start, with its updatedAt", () => {
  const single = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}", read: READ });
  assert.ok(single.includes(`## The ticket\n\n${ticket.url}\n\n${READ_LINE}\n\n${ticket.description}`));
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null, read: READ }], runDir: "/d", planDir: "/d/plan", clones, run: "plan {keys} into {dir}" });
  assert.ok(batch.includes(`${ticket.url}\n\n${READ_LINE}\n\n> ${ticket.description}`));
});

test("a tracker that does not say when the ticket changed is said so, and a brief written with no read has no such line", () => {
  const unknown = ticketReadOf({ description: ticket.description }, Date.UTC(2026, 9, 21, 12, 0, 0));
  const brief = (read?: typeof unknown) => planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}", read });
  assert.ok(brief(unknown).includes("the tracker does not say when the ticket was last updated."));
  assert.equal(brief().includes("Read from the tracker"), false);
});

test("the planning brief lists every blocker and every pull request of each with its state, title and address, marks the ones the plan needs a line for, and shows the exact line form", () => {
  const single = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}", blockers: BLOCKERS, findings: [FINDING] });
  for (const part of [
    "## Its blockers and what they found",
    "- A11-165, Done:",
    `  - merged, "feat: scripted replay", ${FINDING.url}: needs a line. What it found is in \`${FINDING.file}\`.`,
    `  - open, "feat: second step", ${OPEN_PULL}: needs no line.`,
    `  - merged, "title not given by the tracker", ${UNREAD_PULL}: needs no line: the board has not read what it found yet.`,
    "- A11-170, In Progress: no pull request linked: needs no line.",
    "`## What the blockers found` section, before `## Paths`", "Name each by its address", "is refused", "asks you once to add what it misses",
    `\`\`\`markdown\n## What the blockers found\n\n- ${FINDING.url}: <how this pull request's findings apply to this ticket, or why they do not>\n\`\`\``,
  ]) {
    assert.ok(single.includes(part), `the planning brief says ${part}`);
  }
  assert.equal(single.includes(`- ${OPEN_PULL}: <`) || single.includes(`- ${UNREAD_PULL}: <`), false, "the line form holds only the pull requests that need a line");
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null, blockers: BLOCKERS, findings: [FINDING] }], runDir: "/d", planDir: "/d/plan", clones, run: "plan {keys} into {dir}" });
  assert.ok(batch.includes("### Its blockers and what they found") && batch.includes(FINDING.file) && batch.includes("- A11-170, In Progress: no pull request linked: needs no line."), "a batch's brief gives each ticket its own, under the ticket's heading");
  assert.equal(planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" }).includes("Its blockers and what they found"), false, "no blockers and no findings, no section");
});

test("the planning brief of a ticket whose blockers have no pull request on the check's list says no section is required, and lists a blocker with no pull request as needing no line", () => {
  const brief = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}", blockers: [BLOCKERS[1], { key: "A11-171", state: "started", status: "In Progress", pulls: { [OPEN_PULL]: "open" } }] });
  for (const part of ["- A11-170, In Progress: no pull request linked: needs no line.", `  - open, "title not given by the tracker", ${OPEN_PULL}: needs no line.`, "No pull request here needs a line, so the plan needs no `## What the blockers found` section."]) {
    assert.ok(brief.includes(part), `the planning brief says ${part}`);
  }
  assert.equal(brief.includes("is refused"), false, "a plan is not held to a section nobody asked for");
  assert.equal(brief.includes("```markdown"), false, "and no line form is shown");
});

test("a pull request the board read that its blocker no longer links is still listed, under its ticket, so the check's list is whole; a title the tracker gave wins over the one the findings read gave", () => {
  const blocker: Blocker = { key: "A11-165", state: "completed", status: "Done", pulls: { [FINDING.url]: "merged" }, titles: { [FINDING.url]: "feat: tracker title" } };
  const brief = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}", blockers: [blocker], findings: [FINDING, { ...FINDING, key: "A11-168", url: OPEN_PULL, title: "feat: gone", file: "/state/gone.md" }] });
  assert.ok(brief.includes(`  - merged, "feat: tracker title", ${FINDING.url}: needs a line.`));
  assert.ok(brief.includes(`- A11-168, no longer linked by the tracker:\n  - merged, "feat: gone", ${OPEN_PULL}: needs a line.`));
  assert.ok(brief.includes(`- ${OPEN_PULL}: <`), "the line form holds it too");
});

test("a re-plan brief says the earlier plan is detached and copied, shows the lines of the description that changed, and asks for the plan to be written from the new text", () => {
  const replan = { files: ["/d/previous-plan/NBF-1270-0001-plan-x.md"], change: { from: "Clicking does nothing.\n\nDone-when: a toast.", to: "Clicking does nothing.\n\nDone-when: a toast, replayed." }, findings: false };
  const brief = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}", replan });
  for (const part of ["## This is a re-plan", "the board has detached it", "- `/d/previous-plan/NBF-1270-0001-plan-x.md`", "```diff", "- Done-when: a toast.", "+ Done-when: a toast, replayed.",
    "Plan from the ticket's text above, which is the latest", "do not write one"]) {
    assert.ok(brief.includes(part), `the re-plan brief says ${part}`);
  }
  assert.equal(brief.includes("see \"What its blockers found\""), false);
  assert.ok(planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}", replan: { files: [], findings: true } }).includes("A pull request of a blocker merged after that plan was written"));
  assert.equal(planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" }).includes("This is a re-plan"), false, "a first plan is not a re-plan");
});

const numberedLines = (): string[] => Array.from({ length: 12 }, (_, i) => `line ${i}`);

test("diffText shows the lines that differ with two lines of what stays around them, and a gap where more stays", () => {
  const before = numberedLines().join("\n");
  const after = numberedLines().map((line) => (line === "line 6" ? "line six" : line)).join("\n");
  assert.equal(diffText(before, after), "```diff\n...\n  line 4\n  line 5\n- line 6\n+ line six\n  line 7\n  line 8\n...\n```");
});

test("A11-355: a planner is offered the organisation's repositories with no clone beside the clones, and a project naming one of them is its default; with none offered the brief is as it was", () => {
  const withProject = { ...ticket, project: "Backups", projectSummary: "Code: https://github.com/acme/corpus" };
  const options = { ticket: withProject, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" };
  const plain = planBriefText(options);
  const offered = planBriefText({ ...options, uncloned: ["corpus", ".github"] });
  assert.ok(offered.includes("These repositories of the organisation are not cloned on this machine yet."));
  assert.ok(offered.includes("- `corpus`\n- `.github`"));
  assert.ok(offered.includes("Its project, Backups, names the repository `corpus`: the plan's `repo` is `corpus`"), "the project's repository need not be cloned");
  assert.ok(plain.includes("Its project, Backups, names no repository on this machine"), "without it, as before");
  assert.equal(plain.includes("not cloned on this machine yet"), false);
  const batch = (uncloned: readonly string[]) => batchPlanBriefText({ tickets: [{ ticket: withProject, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, uncloned, run: "plan {keys} into {dir}" });
  assert.ok(batch(["corpus"]).includes("or one of the repositories of the organisation that are not cloned yet, which the board clones for you: `corpus`"));
  assert.ok(batch(["corpus"]).includes("Its project, Backups, names the repository `corpus`"));
  assert.equal(batch([]).includes("not cloned yet"), false);
});
