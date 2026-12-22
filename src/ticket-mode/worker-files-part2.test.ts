/**
 * Split out of `src/ticket-mode/worker-files.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { END_AT_PUSH } from "./ci-wait.ts";
import { ESCALATION_RULE } from "./escalation.ts";
import { outcomeExamples } from "./outcome.ts";
import {
  CONFLICT_LINE, batchPlanBriefText, briefText, conflictLine, conflictsIn, planBriefText,
  reviewBriefText, workerSettings, writerBriefText, writerPrompt,
} from "./worker-files.ts";
import { FAKE_TRACKER_WRITING } from "../plugins/fakes/tracker.ts";

import {
  MERGE_STEP, NO_TEAM_STEP, ONLY_TEAM_STEP, PR_REVIEW, STEP_1_NONE, WAITS_ON_CI, WRITER,
  assertSaysEach, briefIn, briefWith, clones, conflictFeedback, conflicted, placedBrief, review,
  reviewed, teamBrief, teamRuleOf, ticket,
} from "./worker-files.test.support.ts";

test("A11-70: a batch's brief names the host file's clones keys as the only repositories order.json may name, or null", () => {
  const brief = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan",
    clones: { a11ign: "/repos/a11y-witness", "agent-org": "/repos/agent-org" }, run: "plan {keys} into {dir}" });
  for (const part of ["It must be exactly one of these names, which are the host file's `clones` keys: `a11ign`, `agent-org`.", "or `null` for a ticket with a question",
    "A name is not the folder its checkout sits in", "the board refuses any other name"]) {
    assert.ok(brief.includes(part), part);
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
  assert.ok(brief.includes("\"waitingOn\": [ { \"fleetJob\": \"<id>\" } | { \"ciRun\": \"<owner/repo>#<runId>\" } | { \"pullRequest\": \"<url>\", \"until\": \"merged|reviewed\" } | { \"ticket\": \"<KEY>\", \"until\": \"done\" } | { \"fleetLease\": \"<holder or label>\" } | { \"fleet\": \"free\" } ], \"until\": \"<ISO time>\" }` and END YOUR TURN"), "the shape, then end the turn");
  for (const narrower of ["\"job\": \"<job name>\"", "\"artifact\": \"<artifact name>\""]) assert.ok(brief.includes(`{ "ciRun": "<owner/repo>#<runId>", ${narrower} }`), narrower);
  assert.match(brief, /The board reads each event itself and prompts you once, when all of them have finished or any has failed, saying what happened \(a job's state and results path, a run's conclusion\), and once more if `until` passes with some still pending/);
  assert.match(brief, /Never write a loop, a `sleep`, an `until` or `while` poll or a `pgrep -f` to wait for any of these/);
});

test("HEY-248: the brief names both lease items and says to wait on the lease, not the ticket, when only the boxes are needed", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /\{ "fleetLease": "A11-794" \}` is over when no lease has that exact holder/);
  assert.match(brief, /`\{ "fleet": "free" \}` when no `capture` or `maintain` lease is held \(`read` leases are shared and do not count\)/);
  assert.match(brief, /wait on its lease, not on the ticket/);
});

test("A11-85: the brief says how to wait on a process started detached: a Monitor on its PID or its log, never a bare claim of working", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /A process you started detached is not background work of yours until a Monitor holds it: it wakes nothing when it ends, so arm a Monitor on its PID or its log \(`until ! kill -0 <pid>; do sleep 5; done`\) before you write `working`/);
  assert.match(brief, /A `working` with no declared events and no shell, Monitor or background agent running is refused: nothing will wake you\./);
});

test("A11-82: a round whose feedback names a conflict merges the base in first, never rebases or force-pushes, keeps both changes, and numbers the feedback steps after it", () => {
  assert.equal(conflictLine("https://github.com/x/nbl-ui-netbox/pull/806", "main"), "https://github.com/x/nbl-ui-netbox/pull/806 conflicts with its base branch main.");
  assert.equal(conflictLine("https://github.com/x/nbl-ui-netbox/pull/806", null), "https://github.com/x/nbl-ui-netbox/pull/806 conflicts with its base branch unknown.");
  assert.equal(CONFLICT_LINE.test(conflictFeedback), true);
  const brief = review(conflictFeedback);
  assert.match(brief, /^1\. The text above says a pull request conflicts with its base branch\. Merge the base branch into your branch before anything else: `git fetch`, then `git merge origin\/<base>`/m);
  assert.match(brief, /Never rebase, and never force-push\. Resolve each conflict keeping both changes' intent, run the repository's own tests, typecheck and lint, and push\./);
  assert.match(brief, /Say in your reply on that pull request which files conflicted and how each was resolved\./);
  assert.match(brief, /^2\. Read that feedback/m);
  assert.match(brief, /^6\. \*\*End the round at the push\.\*\*/m, "the step that ends the round at the push is last, after the merge");
  assert.ok(brief.includes(conflicted), "the round says what started it");
});

test("A11-82: a conflict-free feedback round has no merge step, and a Respond to review round keeps the brief it had", () => {
  // A11-89: every round says how to merge a CONFLICTING base in, in its "When no check has started" section; what this test pins is the numbered
  // merge step the feedback names, which only a conflict in the feedback adds.
  const plain = review("New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice.");
  assert.equal(/^1\. The text above says a pull request conflicts/m.test(plain), false, "nothing conflicts, so no merge step leads the feedback steps");
  assert.match(plain, /^1\. Read that feedback/m);
  const asked = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true });
  assert.equal(/^1\. The text above says a pull request conflicts/m.test(asked), false, "a Respond to review round keeps the brief it had: no merge step is named unless the feedback names a conflict");
  assert.match(asked, /^1\. Read that feedback/m);
});

test("A11-125: a Respond to review round on a run handed back for a conflict names the conflict it answers, and merges the base in first", () => {
  const handedBack = `The pull requests keep getting feedback: the board answered 3 rounds on its own and stopped. Respond to review starts another. The latest: ${conflictFeedback}`;
  const conflict = conflictsIn(handedBack);
  assert.equal(conflict, conflictFeedback, "the conflict line is found in the handed-back text");
  const brief = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true, conflict: conflict ?? undefined });
  assert.ok(brief.includes(`The board handed this run back because:\n\n> ${conflictFeedback}`), "the round says why it was handed back, and quotes the conflict");
  assert.ok(brief.includes(MERGE_STEP), "the round merges the base in first, as a feedback round does");
  assert.match(brief, /^2\. Read that feedback/m);
});

test("A11-125: conflictsIn finds each conflict line a text names, keeps a base with dots, and is null for a text that names none", () => {
  const first = conflictLine("https://github.com/x/a/pull/1", "release/1.2");
  const second = conflictLine("https://github.com/x/b/pull/2", "main");
  assert.equal(conflictsIn(`The latest: ${first}\n${second}`), `https://github.com/x/a/pull/1 conflicts with its base branch release/1.2.\nhttps://github.com/x/b/pull/2 conflicts with its base branch main.`);
  assert.equal(conflictsIn("The latest: New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice."), null);
});

test("A11-125: a Respond to review round on a pull request that does not conflict keeps the brief it has today", () => {
  const today = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true });
  const unnamed = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true, conflict: undefined });
  assert.equal(unnamed, today, "no conflict is the same brief as none given");
  assert.equal(today.includes("The board handed this run back because:"), false, "nothing is quoted");
  assert.equal(/^1\. The text above says a pull request conflicts/m.test(today), false, "no merge step leads the round");
});

test("A11-150: a Respond to review round whose merge of the blocker's branch conflicted says so and merges first; an approval round keeps its ready step", () => {
  const lines = "https://github.com/x/nbl-ui-netbox/pull/806 conflicts with its base branch nbf-1-fit.\nMerging NBF-1's branch `nbf-1-fit` conflicted in ticket.txt.";
  const asked = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true, feedback: lines });
  assert.match(asked, /The merge of the blocker's branch into yours conflicted:/);
  assert.match(asked, /^1\. The text above says a pull request conflicts with its base branch/m, "the merge step leads the round");
  assert.equal(asked.includes("The board handed this run back because:"), false, "it is not a cap hand-back");
  const approved = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true });
  assert.match(approved, /Mark each pull request ready with `gh pr ready <url>`/, "an approval round still marks the drafts ready");
  assert.equal(/^1\. The text above says a pull request conflicts/m.test(approved), false, "an approval round is not given the conflict lines");
});

test("A11-89: every review round tells the worker, when no check has started, to read the merge state first and to merge a conflicting base in", () => {
  const approved = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true });
  const asked = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true });
  for (const [why, brief] of [["approved", approved], ["feedback", review(conflictFeedback)], ["asked", asked]] as const) {
    assert.match(brief, /^## When no check has started$/m, why);
    assert.match(brief, /If you find that no check has started on your head commit, run `gh pr view <url> --json mergeable,mergeStateStatus` for each pull request first\./, why);
    assert.match(brief, /GitHub runs no `pull_request` workflow on a pull request that conflicts with its base, so if it says CONFLICTING or DIRTY, merge the base branch in: `git fetch`, then `git merge origin\/<base>`/, why);
    assert.match(brief, /Never rebase, and never force-push\. Resolve each conflict keeping both changes' intent/, `${why}: never a rebase, and both changes kept`);
    assert.match(brief, /Never write `needs-human`, and never ask a person to re-run CI, for checks that did not start while the pull request is CONFLICTING or DIRTY\./, why);
    assert.match(brief, /Do not wait for checks that have not started or have not finished, and do not write `needs-human` for them: they are not on the escalation list, and the board watches them\./, why);
  }
});

test("A11-306: the first-run brief says: push, write the outcome, end, and do not wait on CI", () => {
  for (const [why, brief] of [["ready", briefWith({ drafts: false })], ["draft", briefWith()]] as const) {
    assert.ok(brief.includes(END_AT_PUSH), `${why}: the brief carries the rule word for word`);
    assert.match(brief, /\*\*End the round at the push\.\*\* Push, write the outcome file, and end your turn\. Do not wait on CI and do not wait for the review: the board watches both, and wakes this run with a new round on a red required check .* and on review feedback\./, why);
    assert.match(brief, /The hook refuses `gh pr checks … --watch`, `gh run watch`, a `sleep` over 60 seconds, and a pause of 10 seconds or more before a read of CI or of the pull request's state, and says so\./, why);
    for (const waits of WAITS_ON_CI) assert.equal(waits.test(brief), false, `${why}: ${waits} is no instruction of the brief`);
  }
});

test("A11-306: every review round ends at the push, as the last step of its steps, and tells the worker to wait for neither the checks on its push nor a second review", () => {
  const rounds = [
    ["approved", reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true })],
    ["feedback", review("New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice.")],
    ["asked", reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true })],
    ["stand-off", reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, standoff: true, feedback: "The reviewer is still not convinced at the same head." })],
  ] as const;
  for (const [why, brief] of rounds) {
    assert.ok(brief.includes(END_AT_PUSH), `${why}: the round carries the rule word for word`);
    const steps = brief.slice(brief.indexOf("## What to do"), brief.indexOf("## When no check has started"));
    const last = steps.split("\n").filter((line) => /^\d+\. /.test(line)).at(-1) ?? "";
    assert.ok(last.includes("**End the round at the push.**"), `${why}: the last step ends the round at the push`);
    for (const waits of WAITS_ON_CI) assert.equal(waits.test(brief), false, `${why}: ${waits} is no instruction of the round`);
    assert.equal(/every check passed on (its|the) last commit/.test(brief), false, `${why}: reviewed does not wait for the checks of the push`);
  }
});

test("A11-89: the first-run brief has no such section, since it never waits for checks", () => {
  const brief = briefWith();
  assert.equal(brief.includes("When no check has started"), false);
  assert.equal(brief.includes("mergeStateStatus"), false);
});

test("A11-82: the approved round tells the worker to merge a conflicting base in before it marks anything ready", () => {
  const brief = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true });
  assert.match(brief, /^If a pull request conflicts with its base branch \(`gh pr view <its url> --json mergeable,mergeStateStatus` says CONFLICTING or DIRTY\), merge the base into your branch first/m);
  assert.ok(brief.indexOf("merge the base into your branch first") < brief.indexOf("1. Mark each pull request ready"), "before step 1");
});

test("A11-86: with tickets.prReview named, the brief runs that skill on the whole diff after the last commit and before any push or pull request, and the body records it", () => {
  const brief = briefWith({ prReview: PR_REVIEW });
  const commit = brief.indexOf("5. Commit with a conventional commit message. Then, BEFORE you push or open a pull request, review your whole diff");
  assert.ok(commit > 0, "step 5 carries the review");
  assert.ok(brief.includes(`call the Skill tool with \`${PR_REVIEW}\` on \`git diff <the repository's default branch>...HEAD\` and anything uncommitted.`), "the skill, on the whole diff");
  assert.ok(brief.includes("Fix every finding, re-run the repository's tests, typecheck and lint, and commit the fixes."), "the tests, typecheck and lint are re-run after a fix");
  assert.ok(brief.includes("The hook refuses a push or a pull request until the skill has run since your last commit, so after you commit fixes run it again."), "the gate is named");
  assert.ok(brief.indexOf("6. Push the branch and open ONE DRAFT") > commit, "the pull request comes after the review");
  assert.ok(brief.includes(`carries the line \`Pre-PR review: ${PR_REVIEW} ran on the whole diff; it changed: <what, or nothing>\`, and, when the change is visible`), "the body records that the review ran");
  assert.equal(brief.includes("Then run the clean-code-review skill on your diff"), false, "step 2 no longer carries the old sentence: step 5 does");
});

test("A11-95: the brief asks for lint beside the install, test and typecheck, and a fix is re-linted before it is pushed (the pre-PR step and a round's push)", () => {
  const brief = briefWith({ prReview: PR_REVIEW });
  assert.ok(brief.includes("use the install, test, typecheck and lint commands they give"), "the install line names lint");
  assert.ok(brief.includes("re-run the repository's tests, typecheck and lint, and commit the fixes."), "step 5 re-runs lint after a fix");
  const round = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, prReview: PR_REVIEW });
  assert.ok(round.includes("fix every finding, re-run the repository's tests, typecheck and lint, and commit the fixes."), "a round re-runs lint after a fix");
  assert.equal(briefWith({ prReview: null }).includes("re-run the repository's tests, typecheck and lint"), false, "the step 5 sentence is the review's; with no review named, step 5 is the bare commit");
});

test("A11-86: with no pre-PR review named, the brief is today's, byte for byte, whether the argument is null or not passed", () => {
  const today = briefWith();
  assert.equal(briefWith({ prReview: null }), today);
  assert.equal(briefWith({ prReview: undefined }), today);
  assert.ok(today.includes("Then run the clean-code-review skill on your diff and fix what it finds."), "POSITIVE CONTROL: today's step 2 sentence stays");
  assert.ok(today.includes("\n5. Commit with a conventional commit message.\n6. Push the branch"), "today's step 5 stays");
  assert.equal(today.includes("Pre-PR review:"), false);
});

test("A11-86: every review round runs the skill on the whole diff before its push when named, and none when absent", () => {
  const rounds: [string, Partial<Parameters<typeof reviewBriefText>[0]>][] = [
    ["approved", {}],
    ["feedback", { feedback: "New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice." }],
    ["asked", { asked: true }],
  ];
  for (const [name, over] of rounds) {
    const roundWith = (prReview?: string | null) => reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed,
      resumed: true, ...over, ...(prReview === undefined ? {} : { prReview }) });
    const named = roundWith(PR_REVIEW);
    assert.ok(named.includes(`BEFORE you push, review the whole diff of each pull request, base to head: call the Skill tool with \`${PR_REVIEW}\``), `${name} round: the review`);
    assert.ok(named.includes("The hook refuses a push until the skill has run since your last commit, so after you commit fixes run it again."), `${name} round: the gate`);
    assert.equal(named.includes("Commit with a conventional commit message, and push. Never force-push."), false, `${name} round: the push step is the review's`);
    const absent = roundWith();
    assert.equal(absent.includes("Skill tool"), false, `${name} round: no review when none is named`);
    assert.ok(absent.includes("Commit with a conventional commit message, and push. Never force-push."), `${name} round: today's push step`);
    assert.equal(roundWith(null), absent, `${name} round: null is absent`);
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
    assert.ok(brief.includes("Each plan file ends with a `## Paths` section listing every file or directory its work will change"), "the section");
    assert.ok(brief.includes("`- \`<repo>:<path>\``"), "its bullet form");
    assert.ok(brief.includes("That one section is what the board's overlap wait and `pr:open` both read"));
  }
  assert.match(batch, /Order a ticket after another only when it needs that ticket's code, or both must change the same file\. Tickets whose paths do not overlap get no `after` and run side by side/);
  assert.equal(plan.includes("order.json"), false, "a ticket planned alone writes no order");
});

test("A11-135: the brief tells a run to run the create-ticket skill in full, in both modes, and forbids no step of it", () => {
  // The README's example instruction is the one a host file starts from, so it is held to the same rule as the built-in one.
  const readme = "Run the a11ign:create-ticket skill, {mode}, for this request: {request}. Make the ticket and attach its plan.";
  for (const mode of ["quick", "grill"] as const) {
    for (const run of [WRITER.run, readme]) {
      const brief = writerBriefText({ writing: FAKE_TRACKER_WRITING, run, request: "x", mode, placement: "auto", form: {}, clones: {}, dir: "/d", pickTeam: "A11" });
      assertSaysEach(brief, [/Run the `a11ign:create-ticket` skill in full/, /call the tracker's create-or-update tool with an `id`/]);
      [/drafts only/i, /\bskip/i, /do not run the grill/i, /no plan/i, /create no ticket/i].forEach((banned) => {
        assert.doesNotMatch(brief, banned, `${mode}: no instruction to skip a step (${banned})`);
      });
    }
  }
});

test("A11-135: the brief states that the run files its own ticket, with the tracker's tools, and that it makes no draft", () => {
  const brief = briefIn("quick");
  assertSaysEach(brief, [
    /You file the ticket yourself, through the tracker's tools/,
    /`mcp__fake__create_ticket`, with no `id`/,
    /`mcp__fake__prepare_upload` and `mcp__fake__attach_upload`, naming only a ticket this run created\. Use the `mcp__fake__` tools\./,
    /Never set `blocks`: it writes a relation on another ticket/,
    /If the instruction above mentions draft files, ignore that: this run writes no draft/,
  ]);
  assert.doesNotMatch(brief, /The draft files|drafts\//, "no draft format is given");
});

test("A11-135: the brief says where each choice of the form lands on the ticket", () => {
  const brief = writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "Show the requests\nA person made", mode: "quick", placement: "manual", form: { project: "Board", repo: "nbl-ui-netbox", goal: "Speed",
    priority: "high", parent: "A11-12" }, dir: "/state/tickets/writer/w1", pickTeam: "A11" });
  assertSaysEach(brief, [
    /^# New ticket: Show the requests$/m,
    /> Show the requests\n> A person made/,
    /for this request: Show the requests\nA person made\./,
    /- Project: Board \(the project of the ticket, by its name\)/,
    /- Repository: `nbl-ui-netbox` \(the last line of the description: `\*\*Repository:\*\* <repo>`\)/,
    /- Goal: Speed \(a label in the group `Goal`\)/,
    /- Priority: high, number 2 \(the ticket's priority number\)/,
    /- Parent: A11-12 \(the ticket's `parentId`: the ticket is filed as a child of it\)/,
    /These are requirements\. Use them as given: you set each one on the ticket you file\./,
    /`parentId`, `blockedBy` and `relatedTo` are set on the ticket you create/,
  ]);
});

test("A11-199: an auto brief leaves all five choices to the writer, and the priority to the request, as one of the tracker's numbers", () => {
  const brief = placedBrief("auto", {});
  assertSaysEach(brief, [
    /## The person's choices\n\nAuto placement: choose the project, repository, goal, priority and parent from the request, as the skill's Steps 7 and 8 say\./,
    /- \*\*Priority:\*\* the number of the form's priority when it names one, else the priority the request warrants, as one of these numbers: urgent 1, high 2, medium 3, low 4, none 0\./,
    /The description ends with `\*\*Repository:\*\* <repo>`: the form's repository or, when it names none, the one of the repositories below that holds the work, if one clearly does\./,
  ]);
  assert.doesNotMatch(brief, /These are requirements|and 0 when the form names none/, "no requirement is given, and the priority no longer defaults to 0");
});

test("A11-199: a manual brief lists each choice the person made as a requirement, and leaves the rest to the writer", () => {
  const brief = placedBrief("manual", { project: "Board", priority: "low" });
  assertSaysEach(brief, [
    /Manual placement:\n- Project: Board \(the project of the ticket, by its name\)\n- Priority: low, number 4 \(the ticket's priority number\)\n\nThese are requirements\. Use them as given: you set each one on the ticket you file\. Each of the five not listed here is yours to choose from the request\./,
  ]);
  assert.doesNotMatch(brief, /Auto placement:|- Repository:|- Goal:|- Parent:/, "an unset choice is not a requirement");
  const all = placedBrief("manual", { project: "Board", repo: "nbl-ui-netbox", goal: "Speed", priority: "none", parent: "A11-12" });
  assert.match(all, /- Priority: none, number 0 /, "No priority is a choice, and is the number 0");
  assert.doesNotMatch(all, /Each of the five not listed here/, "with all five named, none is left to choose");
});

test("A11-199: a manual brief with none of the five set says so, and leaves each to the writer", () => {
  assertSaysEach(placedBrief("manual", {}), [/Manual placement, and the person set none of the five\. Each of the five not listed here is yours to choose from the request\./]);
});

test("A11-267: the Team rule is one ordered list: the request's own team, the configured tracker team, the workspace's only team, and needs-human when none is left", () => {
  const brief = teamBrief("OPS", "A11");
  const rule = teamRuleOf(brief);
  assertSaysEach(rule, [
    /the first of these four that gives a team\. The skill's Step 6 takes the team from this brief, and asks nobody\./,
    /1\. \*\*The request's own team:\*\* `OPS`, the team the board set on this request\. File the ticket in it\./,
    /2\. \*\*The configured tracker team:\*\* `A11`, the team the Pick view lists\./,
    ONLY_TEAM_STEP,
    NO_TEAM_STEP,
  ]);
  assert.ok(rule.indexOf("1. ") < rule.indexOf("2. ") && rule.indexOf("2. ") < rule.indexOf("3. ") && rule.indexOf("3. ") < rule.indexOf("4. "), "in that order");
});

test("A11-267: a request that carries a team names it first, over the Pick team; with none, the Pick team is named; with neither, the only-team step and then needs-human are what is left", () => {
  const requested = teamRuleOf(teamBrief("OPS", "A11"));
  assert.match(requested, /1\. \*\*The request's own team:\*\* `OPS`/);
  assert.match(requested, /2\. \*\*The configured tracker team:\*\* `A11`/, "the Pick team is still the second step, and OPS is not the Pick team");
  const configured = teamRuleOf(teamBrief(null, "A11"));
  assertSaysEach(configured, [STEP_1_NONE, /2\. \*\*The configured tracker team:\*\* `A11`, the team the Pick view lists\./, ONLY_TEAM_STEP, NO_TEAM_STEP]);
  const neither = teamRuleOf(teamBrief(null, null));
  assertSaysEach(neither, [STEP_1_NONE, /2\. \*\*The configured tracker team:\*\* no team is set on this machine\./, ONLY_TEAM_STEP, NO_TEAM_STEP]);
});

test("A11-267: a board-filed request on a host with no Pick team names the team and does not tell the run to end needs-human for want of one", () => {
  const rule = teamRuleOf(teamBrief("A11", null));
  assertSaysEach(rule, [/1\. \*\*The request's own team:\*\* `A11`, the team the board set on this request\. File the ticket in it\./, /2\. \*\*The configured tracker team:\*\* no team is set on this machine\./]);
  assert.doesNotMatch(rule, /1\. [^\n]*needs-human/, "step 1 names a team and ends nothing");
  assert.doesNotMatch(rule, /none: when the form names no parent and no team is set here, end needs-human/, "the old rule that ended every such run is gone");
});

test("A11-267: the Team rule is the same words for every run of the same request, whatever else differs between the runs", () => {
  const first = writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "x", mode: "quick", placement: "auto", form: {}, dir: "/state/w1", team: "A11", pickTeam: null });
  const second = writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "x", mode: "quick", placement: "auto", form: {}, dir: "/state/w2", team: "A11", pickTeam: null });
  assert.equal(teamRuleOf(first), teamRuleOf(second));
});

test("A11-199: the team rule says a parent the writer chooses under Auto sets the team too, when the request has no team of its own", () => {
  assert.match(teamRuleOf(briefIn("quick", "A11")), STEP_1_NONE);
});

test("A11-135: the brief keeps the duplicate check under Possible duplicates, and reads the tracker with read-only tools", () => {
  assertSaysEach(briefIn("quick"), [
    /read-only Fake tools \(`get`, `list`, `search`, `extract`\)/,
    /Name each one under "Possible duplicates" in the description, with the reason/,
    /Auto placement: choose the project, repository, goal, priority and parent from the request, as the skill's Steps 7 and 8 say\./,
  ]);
});

test("A11-135: the outcome the board reads is created with the keys made, or needs-human with the reason and any key made before it", () => {
  assertSaysEach(briefIn("quick"), [
    /\{ "kind": "created", "created": \["A11-140"\] \}/,
    /\{ "kind": "needs-human", "reason": "<why the run cannot finish, which the board shows as its failure>", "created": \["A11-140"\] \}/,
    /Write `\/d\/outcome\.json` as the last thing you do/,
    /every ticket you made, each by its key/,
  ]);
});

test("A11-135: quick runs the skill's unattended create, and grill runs the skill's grill with the person in the terminal, in each case then filing the same ticket", () => {
  const quick = briefIn("quick");
  assertSaysEach(quick, [/You are unattended\. Nobody will answer a question: the skill's unattended create answers its own grill, and you file the ticket\./]);
  assert.doesNotMatch(quick, /Nobody will answer a question: decide/, "the old quick text is gone");
  const grill = briefIn("grill");
  assertSaysEach(grill, [
    /You are interactive: the person is in this run's terminal\. Run the skill's grill with them: ask your questions one at a time, and wait for each answer before the next\./,
    /Write `created` only once the grill is done, the ticket is filed and its plan is attached\./,
  ]);
  assert.doesNotMatch(grill, /Write no draft/);
  assert.doesNotMatch(grill, /Nobody will answer/);
});

test("A11-135: a grill run asks by ending its turn with the question, and no outcome is written to ask", () => {
  const grill = briefIn("grill");
  assert.match(grill, /To ask a question, end your turn with it: the board shows the question to the person and keeps this run, in its terminal, until they answer\. Do not write an outcome to ask a question\./);
  assert.doesNotMatch(briefIn("quick"), /end your turn with it/, "a quick run asks nothing");
});

test("A11-124: the brief names the board's mode, and says it wins over the instruction, in each mode", () => {
  for (const mode of ["quick", "grill"] as const) {
    const brief = briefIn(mode);
    assert.match(brief, /^## The mode$/m);
    assert.match(brief, new RegExp(`whatever the instruction under "What to do" says: \`${mode}\`\.`));
  }
});

test("A11-124: a {mode} placeholder in the instruction is filled with the board's mode, and the instruction names no mode of its own", () => {
  const brief = writerBriefText({ writing: FAKE_TRACKER_WRITING, run: "Run the a11ign:create-ticket skill, {mode}, for this request: {request}.", request: "x", mode: "grill", placement: "auto", form: {}, clones: {}, dir: "/d", pickTeam: null });
  assert.match(brief, /Run the a11ign:create-ticket skill, grill, for this request: x\./);
});

test("A11-124: the first prompt of a grill run asks its first question; a quick run's is the pointer to its brief alone", () => {
  assert.equal(writerPrompt("/d", "quick"), "Read /d/brief.md and follow it.");
  assert.equal(writerPrompt("/d", "grill"), "Read /d/brief.md and follow it. Your first message to me is your first question.");
});

test("A11-94: the writer's brief names the one repository list it may read, and no other repository", () => {
  assertSaysEach(briefIn("quick"), [/- `nbl-ui-netbox` at `\/r\/netbox`/, /read only; never change them/]);
});

test("A11-135: a writer's settings record each creation as it returns, and no other run's settings do", () => {
  const base = { model: "opus", ticketDir: "/d", readDirs: [], hook: { node: "/usr/bin/node", bin: "/tool/src/bin.ts" } };
  const writer = workerSettings({ ...base, writer: FAKE_TRACKER_WRITING }) as any;
  assert.deepEqual(writer.hooks.PostToolUse, [{ matcher: "mcp__fake__create_ticket", hooks: [{ type: "command", command: "/usr/bin/node",
    args: ["/tool/src/bin.ts", "ticket:hook", "post-tool-use", "/d"], timeout: 30 }] }]);
  assert.deepEqual((workerSettings(base) as any).hooks.PostToolUse, [{ matcher: "Bash", hooks: [{ type: "command", command: "/usr/bin/node",
    args: ["/tool/src/bin.ts", "ticket:hook", "post-tool-use", "/d"], timeout: 30 }] }], "a build worker records the pull request its Bash command opens (A11-358), and no ticket");
});

test("A11-257: a worker's unplanned choice appears in the pull request, not as a stop", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { a: "/a" }, worktreeCommand: "wt", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes("Nobody will answer you in this run. Decide anything that is not on the escalation list yourself, in line with the plan and the ticket's Decisions, and list each such choice under \"Decisions made without a person\" in the pull request body. End with `needs-human` only for an item on the list, naming its id."));
  assert.equal(brief.includes("Settle no product or design decision"), false, "the old stop is gone");
  assert.equal(brief.includes("so decide"), false);
  assert.match(brief, /A choice the plan and the ticket leave open, a product one or a technical one, is made in line with the plan and the ticket's Decisions, and listed in the pull request body under the heading "Decisions made without a person", as `Technical:` or `Product:` with its reason/);
  assert.match(brief, /A product decision is what a person sees or does, what a control is called or does/);
  assert.match(brief, /Write `needs-human` only for an item on the escalation list, with its id in `escalation`[^]*Any other question you decide yourself and list under "Decisions made without a person" in the pull request body: it is not a reason to stop\./);
  assert.ok(brief.includes(ESCALATION_RULE), "the worker reads the one list");
  assert.ok(brief.includes('"escalation": "outward"'), "the needs-human example names its item");
});

test("A11-257: both planners decide everything off the escalation list themselves, take the option they would have recommended, and no longer stop for a behaviour grill", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assert.ok(brief.includes(ESCALATION_RULE), "the planner reads the one list");
    for (const said of [/You decide everything that is not on the list yourself, from the boards, the code, the ADRs and the ticket's Decisions/, /Where you would have recommended an option, take it\./,
      /A `QUESTION\.md` is written only for an item on the list, and starts with `\*\*Escalation:\*\* <id>`; the plan check refuses one that does not\./, /a `Product:` bullet is no defect/,
      /the plan carries the line `\*\*Behaviour:\*\* settled by the planner`, followed by each behaviour decision with its reason/]) assert.match(brief, said);
    for (const gone of ["the behaviour grill is needed", "ends that ticket in its `QUESTION.md`, with no plan", "a `Product:` bullet is a defect"]) {
      assert.equal(brief.includes(gone), false, `the old wording is gone: ${gone}`);
    }
  }
  assert.match(batch, /or a `QUESTION\.md` when its plan needs an item of the escalation list/);
  for (const brief of [plan, batch]) assert.match(brief, /A decision of the ticket's that your plan cannot follow is the `contradicts` item: stop with a `QUESTION\.md` that starts `\*\*Escalation:\*\* contradicts`/);
});

test("A11-134: a Grill run's brief grills one ticket, asks its open line and its screen's behaviour, and files nothing: it ends decided", () => {
  const grilled = { ...ticket, description: "## Acceptance\n\n### 4. Decide whether to isolate the failing ticket or keep the stall\n\n**Screen:** yes\n" };
  const brief = writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "Grill NBF-1270", mode: "grill", placement: "auto", form: {}, dir: "/d", pickTeam: "A11", ticket: grilled });
  assert.match(brief, /^# Grill NBF-1270: Refresh Data gives no feedback\n/);
  assert.ok(brief.includes("`### 4. Decide whether to isolate the failing ticket or keep the stall`"));
  assert.match(brief, /the ticket changes a screen\. Ask the person what they see, what each control does/);
  assert.ok(brief.includes("/d/decisions.md"));
  assert.ok(brief.includes('{ "kind": "decided", "ticket": "NBF-1270" }'));
  assert.match(brief, /File no ticket, attach nothing, and change nothing in the tracker/);
  assert.equal(brief.includes("mcp__fake__create_ticket"), false);
});

test("step 7 has a worker decline a design check by default, and do it on a machine with design tools", () => {
  const brief = (options: { designTools?: boolean } = {}) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", ...options });
  for (const text of [brief(), brief({ designTools: false })]) {
    assert.match(text, /7\. If a design gate asks for a design check, decline it with "unattended worker, no design tool access"/);
    assert.doesNotMatch(text, /do it: read the design's values/);
  }
  const done = brief({ designTools: true });
  assert.match(done, /7\. If a design gate asks for a design check, do it: read the design's values with the design tool, measure your result in the running app, look at the design node/);
  assert.match(done, /Decline it only when a design tool call is refused, quoting the refusal in the pull request body\./);
  assert.doesNotMatch(done, /no design tool access/);
});

test("step 5a has a worker capture a changed page before step 6 opens the pull request, only on a machine that can capture", () => {
  const brief = (options: { capture?: boolean } = {}) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", ...options });
  for (const text of [brief(), brief({ capture: false })]) assert.doesNotMatch(text, /ticket:capture/, "a machine that cannot capture is not told to");
  const capturing = brief({ capture: true });
  assert.ok(capturing.indexOf("\n5a. ") > capturing.indexOf("\n5. "), "5a follows the commit step");
  assert.ok(capturing.indexOf("\n5a. ") < capturing.indexOf("\n6. Push the branch"), "5a comes before the step that opens the pull request");
  assert.match(capturing, /^5a\. If your change alters what a page of the board looks like, capture each such page before you open the pull request in step 6: run `atomaut ticket:capture <route> --size 1280x800 --out \/d\/captures\/`/m);
  const expected = [/`\/settings\/models` for the Settings page/, /Commit each PNG as `\.acceptance\/captures\/<name>\.png` on your branch/,
    /\]\(https:\/\/github\.com\/<owner>\/<repo>\/blob\/<head sha>\/\.acceptance\/captures\/<name>\.png\?raw=true\)/, /Do not end `needs-human` to ask a person to look at the page/];
  for (const pattern of expected) assert.match(capturing, pattern);
});
