/**
 * Split out of `src/ticket-mode/worker-files.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  batchPlanBriefText, briefText, planBriefText, PLAN_DEVIATION, reviewBriefText,
  UNMEETABLE_FINDING,
} from "./worker-files.ts";
import type { Blocker } from "./source.ts";
import { ticketReadOf } from "./ticket-read.ts";
import { diffText } from "./brief-ticket-text.ts";

import {
  BLOCKERS, FINDING, OPEN_PULL, READ, READ_LINE, REVIEWED_PR, UNREAD_PULL,
  assertTellsOfUnmeetableFindings, clones, review, reviewed, ticket,
} from "./worker-files.test.support.ts";

test("A11-168: the brief of a next step lists the merged steps and their pull requests, says which step it does, and a first step's brief has no such section", () => {
  const brief = (steps?: { step: number; of: number; prs: string[] }[]) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], steps, clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const next = brief([{ step: 1, of: 9, prs: ["https://github.com/a11ign/agent-org/pull/1811"] }, { step: 2, of: 9, prs: ["https://github.com/a11ign/agent-org/pull/1812", "https://github.com/a11ign/control/pull/9"] }]);
  for (const part of ["## Steps already merged", "- step 1 of 9: https://github.com/a11ign/agent-org/pull/1811", "- step 2 of 9: https://github.com/a11ign/agent-org/pull/1812, https://github.com/a11ign/control/pull/9",
    "This run does step 3 of 9, and only that step.", "git fetch origin && git merge origin/<the repository's default branch>", "open a NEW pull request", "Do not push to the merged pull request"]) {
    assert.ok(next.includes(part), `the next step's brief says ${part}`);
  }
  assert.equal(brief().includes("## Steps already merged"), false);
  assert.equal(brief([]).includes("## Steps already merged"), false);
});

test("A11-168: every brief tells the worker to begin a numbered plan's Partial line and partial outcome with step N of M, and the last step's pull request to close the ticket", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes("When the plan has numbered steps, the `Partial:` line begins `step <N> of <M>`, and the last step's pull request names the ticket `Closes NBF-1270` and has no `Partial:` line."));
  assert.ok(brief.includes("When the plan has numbered steps, `partial` begins `step <N> of <M>`: the board queues step N + 1 when that pull request merges."));
});

test("the worker brief and the review-round brief carry the ticket text as read at start, with its updatedAt", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", read: READ });
  assert.ok(work.includes(`## The ticket\n\n${ticket.url}\n\n${READ_LINE}\n\n${ticket.description}`), "the work brief says when the text was read and last updated, above the text");
  const round = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: REVIEWED_PR, resumed: true, read: READ });
  assert.ok(round.includes(`## The ticket\n\n${ticket.url}\n\n${READ_LINE}\n\n> ${ticket.description}`), "the review round carries the description, quoted, and not only the address");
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

test("the worker brief asks for the pull request body to say which version of the ticket the work was done against, so a reviewer who reads only the pull request can tell", () => {
  const work = (read?: typeof READ) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", read });
  assert.ok(work(READ).includes("`Worked against the ticket as updated 2026-10-21T09:30:00.000Z`"));
  assert.equal(work().includes("Worked against the ticket"), false, "no updatedAt, no line to copy");
  assert.equal(work(ticketReadOf({ description: "x" }, 1)).includes("Worked against the ticket"), false);
});

test("a review round whose ticket changed since the last round says what changed: the lines that differ, and the text the last round read", () => {
  const before = ticketReadOf({ description: "Clicking does nothing visible.\n\nDone-when: a toast shows.", updatedAt: "2026-10-21T08:00:00.000Z" }, Date.UTC(2026, 9, 21, 9, 0, 0));
  const now = ticketReadOf({ description: "Clicking does nothing visible.\n\nDone-when: a toast shows, and the button is disabled.", updatedAt: "2026-10-21T11:00:00.000Z" }, Date.UTC(2026, 9, 21, 12, 0, 0));
  const round = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: REVIEWED_PR, resumed: true, read: now, previous: before });
  for (const part of ["### The ticket changed since your last round", "last updated 2026-10-21T11:00:00.000Z", "last updated 2026-10-21T08:00:00.000Z", "- Done-when: a toast shows.", "+ Done-when: a toast shows, and the button is disabled.",
    "The description your last round read:", "> Done-when: a toast shows."]) {
    assert.ok(round.includes(part), `the round names ${part}`);
  }
  const unchanged = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: REVIEWED_PR, resumed: true, read: now, previous: { ...now, readAt: 1 } });
  assert.equal(unchanged.includes("The ticket changed since your last round"), false, "an unchanged description has no such section");
  assert.equal(reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: REVIEWED_PR, resumed: true, read: now }).includes("The ticket changed since your last round"), false, "a round with no earlier read has none");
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

test("the worker brief names the findings files too, in its section on the tickets that blocked it, for a ticket queued with no planning", () => {
  const blocker: Blocker = { key: "A11-165", state: "completed", status: "Done", pulls: { [FINDING.url]: "merged" } };
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], blockers: [blocker], clones, worktreeCommand: "w", prOpenCommand: "p", findings: [FINDING] });
  assert.ok(brief.includes(`What their merged pull requests found is saved in these files. Read each: it may change how this ticket is worked.\n\n- \`${FINDING.file}\` (A11-165, #3)`));
  assert.equal(briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], blockers: [blocker], clones, worktreeCommand: "w", prOpenCommand: "p" }).includes("What their merged pull requests found"), false);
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

test("diffText shows the lines that differ with two lines of what stays around them, and a gap where more stays", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`);
  const before = lines(12).join("\n");
  const after = lines(12).map((line) => (line === "line 6" ? "line six" : line)).join("\n");
  assert.equal(diffText(before, after), "```diff\n...\n  line 4\n  line 5\n- line 6\n+ line six\n  line 7\n  line 8\n...\n```");
});

test("A11-173: rule 6 and the outcome section say partial is build work a later run does, After-merge lines are not partial, and a run's sibling pull requests say Refs with no partial", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const rule6 = brief.split("\n").find((line) => line.startsWith("6. ")) ?? "";
  assert.ok(rule6.includes("`Partial:` is for build work a later run of this ticket does, a plan step."), "partial is a plan step");
  assert.ok(rule6.includes("An After-merge line of the ticket's Done-when is not partial: the board completes the ticket when the pull requests merge and lists those lines, so a pull request that leaves only After-merge lines names the ticket `Closes NBF-1270`."));
  assert.ok(rule6.includes("When your pull requests finish the ticket together (two repositories, say), each names the ticket `Refs NBF-1270`, because one `Closes` would complete the ticket on the first merge, and each `Partial:` line names the run's other pull requests; your outcome then has no `partial`, and the board completes the ticket once all of them have merged."));
  assert.ok(brief.includes("`partial` is what remains of the ticket once every pull request of this run has merged, and only build work a later run does. It is not what one pull request leaves to its sibling in this run, and not an After-merge line of the Done-when: a run whose pull requests finish the ticket together has no `partial`."), "the outcome section says the same");
});

test("A11-181: the outcome section says partial names what is still owed, never what was done, is absent when the pull request says Closes, and the board follows the pull request's declaration", () => {
  const sentence = (keywords?: { closing: string; nonClosing: string }) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", ...(keywords ? { keywords } : {}) });
  assert.ok(sentence().includes("`partial` names what is still owed, never what was done: when the pull request's body says `Closes NBF-1270`, the outcome has no `partial` at all. The board follows the merged pull request's own `Closes` or `Partial:` declaration when the two disagree, and shows the disagreement on the card."));
  assert.ok(sentence({ closing: "Resolves", nonClosing: "Relates" }).includes("when the pull request's body says `Resolves NBF-1270`, the outcome has no `partial` at all. The board follows the merged pull request's own `Resolves` or `Partial:` declaration"), "a source with its own words is briefed with them");
});

test("A11-173: a counted step's brief says the board counted it and asks for step N of M", () => {
  const brief = (steps: { step: number; of: number; prs: string[]; counted?: true }[]) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], steps, clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const counted = brief([{ step: 2, of: 9, prs: ["https://github.com/a11ign/agent-org/pull/1816"], counted: true }]);
  assert.ok(counted.includes("- step 2 of 9: https://github.com/a11ign/agent-org/pull/1816 (counted by the board: the Partial line named no step)"), "the merged step is marked");
  assert.ok(counted.includes("This run does step 3 of 9, and only that step."));
  assert.ok(counted.includes("The Partial line of step 2's pull request named no step, so the board counted it as step 2 of 9. Check the merged pull requests above against the plan before you start, do the first step none of them did, and name it `step <N> of <M>` in your `Partial:` line."));
  const named = brief([{ step: 2, of: 9, prs: ["https://github.com/a11ign/agent-org/pull/1816"] }]);
  assert.equal(named.includes("counted"), false, "a step the declaration named says nothing of counting");
});

// A11-175: a plan delivered in steps gives each step its own section and paths, which the board holds for a run on that step and quotes to a reviewer.
test("A11-175: both planner briefs tell the planner to give each step of a numbered plan a `### Step <N> of <M>` section that ends with that step's own paths, and keep ## Paths complete", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assert.ok(brief.includes("A plan delivered in numbered steps, one pull request each, gives each step a `### Step <N> of <M>: <title>` section that ends with that step's own `- \`<repo>:<path>\`` bullets"));
    assert.ok(brief.includes("the board holds only the current step's paths and its open pull requests' files, and gives a reviewer that step's section"));
    assert.ok(brief.includes("`## Paths` still lists every path of every step, because `pr:open` reads it as the Region."));
  }
});

test("A11-219: a plan with numbered steps has its worker write the step it is on in its outcome file, and a run without steps is not told to", () => {
  const brief = (options: { numberedSteps?: boolean } = {}) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", ...options });
  const line = '{ "kind": "working", "reason": "<the step you are on>", "currentStep": <N> }';
  assert.ok(brief({ numberedSteps: true }).includes(line), "the brief shows the progress note");
  assert.match(brief({ numberedSteps: true }), /That is the one `working` that is not about background work: it is only a progress note, and your turn still ends on a real outcome/, "and says it is not the background-work `working`");
  assert.equal(brief({ numberedSteps: false }).includes("currentStep"), false);
  assert.equal(brief().includes("currentStep"), false);
  assert.match(brief(), /nothing will wake you\.\n\nA person may answer you here/, "the paragraphs around the working rule are as they were without steps");
  assert.match(brief({ numberedSteps: true }), /nothing will wake you\.\n\nThe plan has numbered steps[^\n]*\n\nA person may answer you here/, "and with steps the new paragraph stands alone between them");
});

test("A11-355: a worker is told to name a repository of the organisation as owner/repo in a wrong-repo outcome, and that the board clones it and starts it again", () => {
  const text = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p" });
  assert.ok(text.includes("When it belongs in another repository of the organisation, name it as `owner/repo`: the board clones it if this machine has not, and starts you again there, so nothing is asked of a person."));
  assert.ok(text.includes("If the fix belongs in none of these (a backend service, a plugin, another team's code), change nothing and write a `wrong-repo` outcome naming where it belongs."), "a repository outside the organisation is still a wrong-repo");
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

test("HEY-83: a feedback round is told to raise a finding it cannot meet as a session ask and not to end the round, with the outcome it writes", () => {
  const rounds = [review("New review feedback."), reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: reviewed, resumed: true, asked: true }),
    reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: reviewed, resumed: true, decisions: true })];
  rounds.forEach(assertTellsOfUnmeetableFindings);
  assert.match(UNMEETABLE_FINDING, /is not a reason to end the round/);
  assert.ok(UNMEETABLE_FINDING.includes('"escalation": "contradicts"'));
  assert.ok(UNMEETABLE_FINDING.includes("Never write `reviewed`"));
  assert.equal(review().includes(UNMEETABLE_FINDING), false, "a person's approval answers no review yet");
});

test("HEY-82: a first round and a round that answers a review are told to record a departure from the plan as a decision request before pushing", () => {
  const first = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p" });
  assert.ok(first.includes(PLAN_DEVIATION), "the first run");
  assert.ok(review("New review feedback.").includes(PLAN_DEVIATION), "a feedback round");
  assert.equal(review().includes(PLAN_DEVIATION), false, "a person's approval changes no code");
  assert.match(PLAN_DEVIATION, /do not push it yet/);
  assert.match(PLAN_DEVIATION, /add_decision <KEY>/);
  assert.ok(PLAN_DEVIATION.includes('"escalation": "contradicts"'));
  assert.match(PLAN_DEVIATION, /A note in the README or the pull request body alone does not record a departure\./);
});

test("HEY-248: the brief of a run let go from a wait on another ticket names the ticket and what ended the wait, for a work round and a review round", () => {
  const released = [{ key: "A11-794", by: "decision" as const, at: 1 }, { key: "A11-800", by: "unlink" as const, at: 2 }];
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "wt", prOpenCommand: "pr", released });
  const round = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: [], resumed: true, released });
  const said = [/## A wait you declared has ended/, /- A11-794: a person added a decision to this ticket after you declared the wait\./, /- A11-800: a person removed the relation that made it block this ticket\./,
    /Read the ticket's Decisions before you go on/, /Do not declare a wait on A11-794, A11-800 again unless the Decisions still require that ticket to be done/];
  for (const brief of [work, round]) for (const part of said) assert.match(brief, part);
  assert.doesNotMatch(briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "wt", prOpenCommand: "pr" }), /A wait you declared has ended/);
});
