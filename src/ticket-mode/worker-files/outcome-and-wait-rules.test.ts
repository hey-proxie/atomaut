/** The outcomes a worker writes (checked, done, working, partial), the rule of its last step, and the waits it declares on a fleet job, CI, a pull request or a ticket. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { declare } from "../queue/merge/queue-declarations.ts";
import { outcomeExamples } from "../ticket-source/outcome.ts";
import { clones, review, ticket } from "./brief-fixture.ts";
import type { BriefOptions, ClosingSentences } from "./outcome-and-wait-rules.types.ts";
import { briefText, planBriefText, reviewBriefText } from "./worker-files.ts";

const briefWithClosingKeywords = (keywords?: ClosingSentences) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", ...(keywords && { keywords }) });

const briefWithOptions = (options: BriefOptions = {}) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", ...options });

test("A11-272: the worker's brief says a ticket wait ends its turn, that the board records the blocker and queues it behind, and that it never keeps its files while it waits", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /A `ticket` wait ends your turn like the others: the board records that ticket as a blocker of yours, closes your run and queues the ticket behind it, and resumes your own session once that ticket is done, or has opened or merged the pull request you asked for, so you never hold the wait in your pane and never keep your files while you wait/);
});

test("a worker may end on checked when nothing needs to change, and is told needs-human is only for an item on the escalation list", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes(outcomeExamples(["checked"])), "checked is one of the outcomes, with an example");
  assert.match(brief, /Write `checked` when you looked at what the ticket asks and nothing needs to change, but you cannot write `done`/);
  assert.match(brief, /the ticket is only a parent whose work is all in its child tickets \(name them, so the person queues them\)/);
  assert.match(brief, /Write `needs-human` only for an item on the escalation list, with its id in `escalation`/);
});

test("A11-91: the worker's brief says when to write done and when checked, lists done with its evidence, and lets it propose an edit to the ticket's text", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes(outcomeExamples(["done"])), "done is one of the outcomes, with its evidence in the example");
  assert.match(brief, /Write `done` only when no code and no pull request is needed and \*\*every Done-when item of the ticket is verified\*\*/, "done: every Done-when verified");
  assert.match(brief, /The `evidence` list has one line per Done-when item: what you ran or read, and what it showed/, "done: the evidence says what was seen");
  assert.match(brief, /A prediction is not evidence/, "done: a prediction never fills evidence");
  assert.match(brief, /Never write `done` for a ticket with open sub-issues, which complete it, and never after you opened a pull request/, "done: never for a parent, nor after a pull request");
  for (const [pattern, why] of [
    [/Write `checked` when you looked at what the ticket asks and nothing needs to change, but you cannot write `done`/, "checked: not done"],
    [/say whether the ticket is finished.*"finished": true.*"finished": false.*"left".*"who"/, "HEY-273: checked says whether the ticket is finished"],
    [/a Done-when item is not verifiable by you, or the ticket is only a parent whose work is all in its child tickets/, "checked: why it is not finished"],
    [/only the ticket's After-merge lines are left, add `"onlyAfterMerge": true` beside `"finished": false`/, "checked: the one case the board closes (HEY-385)"],
    [/"edit": \{ "title": "<the title it should have>", "description": "<the whole description it should have>", "why": "<what is wrong, and what shows it>" \}/, "the edit field"],
    [/A ticket's own title or description may be what is wrong/, "when to propose an edit"],
  ] as const) assert.match(brief, pattern, why);
  assert.match(brief, /Propose an edit only to correct the text, never to narrow what the ticket asks/);
});

test("A11-91: the planning and review briefs neither list done nor propose an edit", () => {
  const planning = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  for (const brief of [planning, review()]) {
    assert.doesNotMatch(brief, /"kind": "done"/);
    assert.doesNotMatch(brief, /"edit"/);
  }
});

test("A11-80: a worker may end a turn on working only while its own background work runs and will wake it, and never to park a question", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes(outcomeExamples(["working"])), "working is one of the outcomes, with an example");
  for (const pattern of [
    /Otherwise, write `working` only while your own background work \(a background shell, a Monitor or a background agent\) is genuinely still running and will wake you when it finishes/,
    /Never write `working` to park a question or to wait on a person: that is `needs-human`/,
    /write the outcome file again with how the run ended, or with `working` again if more of it is still running/,
  ]) assert.match(brief, pattern);
});

test("A11-236: the brief tells a worker to write the job and the time before a long wait, and says what the board does with them", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes("Before a long wait, write `{ \"kind\": \"working\", \"reason\": \"...\", \"waitingOn\": \"<what>\", \"until\": \"<ISO time>\" }`"), "the shape, as the ticket words it");
  assert.match(brief, /the board shows the run as waiting on background work until `until`, which is a time still ahead when you write it \(3 hours after you wrote the file when there is no `until`\), and prompts you once when `until` passes, then marks it stalled if you stay idle and write nothing newer, naming what it waited on/);
});

test("A11-245: the brief tells a worker to declare a wait on a fleet job, a CI run, a pull request or a ticket, end its turn, and write no wait loop", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes("\"waitingOn\": [ { \"fleetJob\": \"<id>\" } | { \"ciRun\": \"<owner/repo>#<runId>\" } | { \"pullRequest\": \"<url>\", \"until\": \"merged|reviewed\" } | { \"ticket\": \"<KEY>\", \"until\": \"opened|merged|done\" } | { \"fleetLease\": \"<holder or label>\" } | { \"fleet\": \"free\" } | { \"fleetBoxes\": 1 } | { \"file\": \"<repo>:<path>\" } ], \"until\": \"<ISO time>\" }` and END YOUR TURN"), "the shape, then end the turn");
  for (const narrower of ["\"job\": \"<job name>\"", "\"artifact\": \"<artifact name>\""]) assert.ok(brief.includes(`{ "ciRun": "<owner/repo>#<runId>", ${narrower} }`), narrower);
  assert.match(brief, /The board reads each event itself and prompts you once, when all of them have finished or any has failed, saying what happened \(a job's state and results path, a run's conclusion\), and once more if `until` passes with some still pending/);
  assert.match(brief, /Never write a loop, a `sleep`, an `until` or `while` poll or a `pgrep -f` to wait for any of these/);
});

test("HEY-248: the brief names both lease items and says to wait on the lease, not the ticket, when only the boxes are needed", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /\{ "fleetLease": "A11-794" \}` is over when no lease has that exact holder/);
  assert.match(brief, /`\{ "fleet": "free" \}` when no `capture` or `maintain` lease is held \(`read` leases are shared and do not count\)/);
  assert.match(brief, /wait on its lease, not on the ticket/);
  assert.ok(brief.includes("Need one or a few boxes: `{ \"fleetBoxes\": 1 }`"), "the box wait is named");
  assert.ok(brief.includes("`{ \"fleet\": \"free\" }` is only for work that needs the whole fleet with nothing else running"));
});

test("A11-85: the brief says how to wait on a process started detached: a Monitor on its PID or its log, never a bare claim of working", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /A process you started detached is not background work of yours until a Monitor holds it: it wakes nothing when it ends, so arm a Monitor on its PID or its log \(`until ! kill -0 <pid>; do sleep 5; done`\) before you write `working`/);
  assert.match(brief, /A `working` with no declared events and no shell, Monitor or background agent running is refused: nothing will wake you\./);
});

test("A11-168: every brief tells the worker to begin a numbered plan's Partial line and partial outcome with step N of M, and the last step's pull request to close the ticket", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes("When the plan has numbered steps, the `Partial:` line begins `step <N> of <M>`, and the last step's pull request names the ticket `Closes NBF-1270` and has no `Partial:` line."));
  assert.ok(brief.includes("has no `Partial:` line. When a step takes more than one pull request, each one but the one that finishes it names in its `Partial:` line the last step finished (`step 0 of <M>` before any is) and also has a line `Part-of: step <K> of <M>` naming the step it is part of, so the reviewer judges it against that step."), "HEY-323");
  assert.ok(brief.includes("When the plan has numbered steps, `partial` begins `step <N> of <M>`: the board queues step N + 1 when that pull request merges."));
});

test("HEY-524: the brief's wording for pull requests that finish a step together is one `declare` reads as finishing it", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes("When your pull requests finish step <K> together (the last step too), each names the ticket `Refs NBF-1270`, has that `Part-of:` line and a `Partial:` line that reads `step <K-1> of <M>; step <K> finishes when <the other pull requests> have merged`, naming each one by its web address or as `<owner>/<repo>#<n>`, and the board finishes the step once all of them have merged."));
  const template = present(/a `Partial:` line that reads `([^`]+)`/.exec(brief), "the Partial line wording in the brief")[1];
  const other = "https://github.com/a11ign/agent-org/pull/2";
  const remains = template.replace("<K-1>", "1").replaceAll("<K>", "2").replaceAll("<M>", "2").replace("<the other pull requests>", () => other);
  const read = [{ url: "https://github.com/a11ign/agent-org/pull/1", declaration: { kind: "partial" as const, remains }, partOf: { step: 2, of: 2 } }];
  assert.equal(declare(read, 2, new Set([other])).kind, "closes");
});

test("A11-173: rule 6 and the outcome section say partial is build work a later run does, After-merge lines are not partial, and a run's sibling pull requests say Refs with no partial", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const rule6 = brief.split("\n").find((line) => line.startsWith("6. ")) ?? "";
  assert.ok(rule6.includes("`Partial:` is for build work a later run of this ticket does, a plan step."), "partial is a plan step");
  assert.ok(rule6.includes("An After-merge line of the ticket, wherever it stands, is not partial: the board completes the ticket when the pull requests merge and lists those lines, so a pull request that leaves only After-merge lines names the ticket `Closes NBF-1270`."));
  assert.ok(rule6.includes("When your pull requests finish the ticket together (two repositories, say), each names the ticket `Refs NBF-1270`, because one `Closes` would complete the ticket on the first merge, and each `Partial:` line names the run's other pull requests; your outcome then has no `partial`, and the board completes the ticket once all of them have merged."));
  assert.ok(brief.includes("`partial` is what remains of the ticket once every pull request of this run has merged, and only build work a later run does. It is not what one pull request leaves to its sibling in this run, and not an After-merge line of the ticket: a run whose pull requests finish the ticket together has no `partial`."), "the outcome section says the same");
});

test("A11-181: the outcome section says partial names what is still owed, never what was done, is absent when the pull request says Closes, and the board follows the pull request's declaration", () => {
  assert.ok(briefWithClosingKeywords().includes("`partial` names what is still owed, never what was done: when the pull request's body says `Closes NBF-1270`, the outcome has no `partial` at all. The board follows the merged pull request's own `Closes` or `Partial:` declaration when the two disagree, and shows the disagreement on the card."));
  assert.ok(briefWithClosingKeywords({ closing: "Resolves", nonClosing: "Relates" }).includes("when the pull request's body says `Resolves NBF-1270`, the outcome has no `partial` at all. The board follows the merged pull request's own `Resolves` or `Partial:` declaration"), "a source with its own words is briefed with them");
});

test("A11-219: a plan with numbered steps has its worker write the step it is on in its outcome file, and a run without steps is not told to", () => {
  const line = '{ "kind": "working", "reason": "<the step you are on>", "currentStep": <N> }';
  assert.ok(briefWithOptions({ numberedSteps: true }).includes(line), "the brief shows the progress note");
  assert.match(briefWithOptions({ numberedSteps: true }), /That is the one `working` that is not about background work: it is only a progress note, and your turn still ends on a real outcome/, "and says it is not the background-work `working`");
  assert.equal(briefWithOptions({ numberedSteps: false }).includes("currentStep"), false);
  assert.equal(briefWithOptions().includes("currentStep"), false);
  assert.match(briefWithOptions(), /nothing will wake you\.\n\nA person may answer you here/, "the paragraphs around the working rule are as they were without steps");
  assert.match(briefWithOptions({ numberedSteps: true }), /nothing will wake you\.\n\nThe plan has numbered steps[^\n]*\n\nA person may answer you here/, "and with steps the new paragraph stands alone between them");
});

test("A11-355: a worker is told to name a repository of the organisation as owner/repo in a wrong-repo outcome, and that the board clones it and starts it again", () => {
  const text = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p" });
  assert.ok(text.includes("When it belongs in another repository of the organisation, name it as `owner/repo`: the board clones it if this machine has not, and starts you again there, so nothing is asked of a person."));
  assert.ok(text.includes("If the fix belongs in none of these (a backend service, a plugin, another team's code), change nothing and write a `wrong-repo` outcome naming where it belongs."), "a repository outside the organisation is still a wrong-repo");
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

test("HEY-557: the brief of a run let go by its own deadline asks it to check what it needed, and does not send it to the Decisions", () => {
  const released = [{ key: "A11-794", by: "deadline" as const, at: 1 }];
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "wt", prOpenCommand: "pr", released });
  assert.match(work, /- A11-794: the deadline you gave has passed\./);
  assert.match(work, /Check whether what you needed from A11-794 is there now\. Then go on, or declare a new wait with a new `until`\./);
  assert.doesNotMatch(work, /Read the ticket's Decisions before you go on/);
});

test("HEY-557: waits ended two ways each get their own advice", () => {
  const released = [{ key: "A11-794", by: "unlink" as const, at: 1 }, { key: "A11-800", by: "deadline" as const, at: 2 }];
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "wt", prOpenCommand: "pr", released });
  assert.match(work, /Do not declare a wait on A11-794 again[^\n]*\n\nCheck whether what you needed from A11-800 is there now\./);
});

test("HEY-557: the worker's brief says its until ends a ticket wait, and that without one the wait lasts until the ticket is done", () => {
  assert.match(briefWithOptions(), /`until` is optional here too: the one you write also ends a ticket wait, so your session is resumed once it passes although what you waited for has not happened, and without one a ticket wait lasts until it does/);
});


test("HEY-557: the worker's brief lists the pull request waits on a ticket and says when to use which", () => {
  const brief = briefWithOptions();
  assert.match(brief, /\{ \\?"ticket\\?": \\?"<KEY>\\?", \\?"until\\?": \\?"opened\|merged\|done\\?" \}/);
  assert.match(brief, /`opened` to build on the branch of its pull request, `merged` to need the change on the default branch, `done` only when you need the whole ticket/);
  assert.match(brief, /A pull request that had merged before the board first read the wait does not count, so give an `until` with `opened` and `merged`/);
});
