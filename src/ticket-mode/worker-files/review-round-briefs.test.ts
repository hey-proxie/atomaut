/** The briefs of a review round: the feedback or approval it answers, the conflict it merges first, the checks it never waits for, and the review of its diff before the push. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { END_AT_PUSH } from "../hook/ci-wait.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { briefWith, clones, PR_REVIEW, review, reviewed, REVIEWED_PR, ticket } from "./brief-fixture.ts";
import { OWN_PROCESS_WAIT } from "./review-brief-rules.ts";
import type { PrReviewText } from "./review-round-briefs.types.ts";
import { briefText, CONFLICT_LINE, conflictLine, conflictsIn, PLAN_DEVIATION, publishBriefText, reviewBriefText, reviewPrompt, UNMEETABLE_FINDING } from "./worker-files.ts";

test("A11-306: a review round waits on its own processes in the foreground, each call under 10 minutes, and never ends its turn or a background task to wait; it waits on neither CI nor the review", () => {
  for (const brief of [review(), review("New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice.")]) {
    assertWaitsInForeground(brief);
  }
});

function assertWaitsInForeground(brief: string): void {
  assert.equal(brief.includes("--interval 30"), false, "no blocking command that returns when the checks finish");
  assert.match(brief, /Wait on a process you started yourself, such as a build or a test run, in the foreground, with a blocking command, and keep each Bash call under 10 minutes\./);
  assert.match(brief, /Never end your turn to wait for it, and never wait with `run_in_background` or a background task/);
  assert.match(brief, /The one background wait the brief allows is a Monitor on a process you started detached \(with `nohup`, `&`, `setsid` or a unit\)/, "a detached process is waited on by a Monitor, the one background wait the brief allows");
}

test("HEY-614: the first-run brief holds the review round's rule on waiting for its own processes, word for word, and excepts the background work it asks for", () => {
  assert.ok(review().includes(OWN_PROCESS_WAIT), "POSITIVE CONTROL: the review round carries it");
  for (const [why, brief] of [["ready", briefWith({ drafts: false })], ["draft", briefWith()]] as const) {
    assert.ok(brief.includes(OWN_PROCESS_WAIT), `${why}: the brief carries the rule word for word`);
    assert.ok(brief.includes(`${OWN_PROCESS_WAIT} The exceptions in this run are \`atomaut break-check\`, a local review of your diff and an agent you start: each may run as background work, which wakes you when it ends, and your turn may end on a \`working\` outcome while it runs.`), `${why}: the background work the brief asks for stays allowed`);
  }
});

test("a round the board started on new feedback names it, marks nothing ready, and writes reviewed once its findings are answered and pushed, without waiting for the checks", () => {
  const feedback = "New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice.";
  const brief = review(feedback);
  assert.match(brief, /^# NBF-1270: feedback round for Refresh Data gives no feedback\n/);
  assert.ok(brief.includes(`> ${feedback}`), "what started the round, quoted");
  assert.match(brief, /do not run `gh pr ready`/);
  assert.equal(/1\. Mark each pull request ready/.test(brief), false);
  assert.match(brief, /Write `reviewed` once every finding is answered and what it needed is pushed\. The checks on your push are the board's to watch, not yours to wait for\./);
  assert.match(review(), /1\. Mark each pull request ready with `gh pr ready <url>`\./, "POSITIVE CONTROL: a person's approval still marks them ready");
  assert.equal(reviewPrompt("/d", "feedback"), "New feedback reached this ticket's pull requests. Read /d/brief.md and follow it.");
  assert.equal(reviewPrompt("/d", "asked"), "A person asked you to answer the feedback on this ticket's pull requests. Read /d/brief.md and follow it.");
  assert.equal(reviewPrompt("/d"), "A person reviewed this ticket's pull requests and approved them. Read /d/brief.md and follow it.");
});

test("a publish run's brief fills in the pull requests one per line and its folder, and names the links file and the outcome it ends on", () => {
  const prs = [reviewed[0], { repo: "nbl-ui-platform", url: "https://github.com/x/nbl-ui-platform/pull/9" }];
  const brief = publishBriefText({ dir: "/state/tickets/publish/p1", prs, run: "Run the post-pr-to-slack skill on these pull requests, all in one go: {prs}. Then write {dir}/published.json" });
  assert.ok(brief.includes(`all in one go: ${prs[0].url}\n${prs[1].url}. Then write /state/tickets/publish/p1/published.json`));
  assert.ok(brief.includes('{ "links": ["<message url>"] }'));
  assert.ok(brief.includes("`/state/tickets/publish/p1/outcome.json`"));
  assert.ok(brief.includes('{ "kind": "published" }'));
});

test("a round a person asked for with Respond to review says so, answers the current feedback, and marks nothing ready", () => {
  const brief = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true });
  assert.match(brief, /^# NBF-1270: feedback round for /);
  assert.match(brief, /A person asked you to answer the current feedback on your pull requests: their reviews, comments and failing checks\. You wrote these/);
  assert.match(brief, /do not run `gh pr ready`/);
  assert.equal(brief.includes("the board started this round"), false);
});

const conflicted = `New feedback reached your pull requests after your last round, so the board started this round to answer it.`;
const conflictFeedback = `${conflictLine("https://github.com/x/nbl-ui-netbox/pull/806", "main")}`;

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
  const plain = review("New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice.");
  assert.equal(/^1\. The text above says a pull request conflicts/m.test(plain), false, "nothing conflicts, so no merge step leads the feedback steps");
  assert.match(plain, /^1\. Read that feedback/m);
  const asked = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true });
  assert.equal(/^1\. The text above says a pull request conflicts/m.test(asked), false, "a Respond to review round keeps the brief it had: no merge step is named unless the feedback names a conflict");
  assert.match(asked, /^1\. Read that feedback/m);
});

const MERGE_STEP = "1. The text above says a pull request conflicts with its base branch. Merge the base branch into your branch before anything else: `git fetch`, then `git merge origin/<base>` in the worktree of each such pull request. Never rebase, and never force-push. Resolve each conflict keeping both changes' intent, run the repository's own tests, typecheck and lint, and push. Say in your reply on that pull request which files conflicted and how each was resolved.";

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
    assertNoCheckStarted(why, brief);
  }
});

function assertNoCheckStarted(why: string, brief: string): void {
  assert.match(brief, /^## When no check has started$/m, why);
  assert.match(brief, /If you find that no check has started on your head commit, run `gh pr view <url> --json mergeable,mergeStateStatus` for each pull request first\./, why);
  assert.match(brief, /GitHub runs no `pull_request` workflow on a pull request that conflicts with its base, so if it says CONFLICTING or DIRTY, merge the base branch in: `git fetch`, then `git merge origin\/<base>`/, why);
  assert.match(brief, /Never rebase, and never force-push\. Resolve each conflict keeping both changes' intent/, `${why}: never a rebase, and both changes kept`);
  assert.match(brief, /Never write `needs-human`, and never ask a person to re-run CI, for checks that did not start while the pull request is CONFLICTING or DIRTY\./, why);
  assert.match(brief, /Do not wait for checks that have not started or have not finished, and do not write `needs-human` for them: they are not on the escalation list, and the board watches them\./, why);
}

/** The patterns of a wait on CI that a brief must not contain: the board watches the checks and wakes the run on a red required check, so the round ends at the push. */
const WAITS_ON_CI = [/Wait at most/, /--interval/, /gh pr checks <url> --watch/, /If one fails, fix it, push, and wait again/, /Wait for each one's checks/, /sleep \d+; gh (run|pr)/];

test("A11-306: the first-run brief says: push, write the outcome, end, and do not wait on CI", () => {
  for (const [why, brief] of [["ready", briefWith({ drafts: false })], ["draft", briefWith()]] as const) {
    assertFirstRunEndsAtPush(why, brief);
  }
});

function assertFirstRunEndsAtPush(why: string, brief: string): void {
  assert.ok(brief.includes(END_AT_PUSH), `${why}: the brief carries the rule word for word`);
  assert.match(brief, /\*\*End the round at the push\.\*\* Push, write the outcome file, and end your turn\. Do not wait on CI and do not wait for the review: the board watches both, and wakes this run with a new round on a red required check .* and on review feedback\./, why);
  assert.match(brief, /The hook refuses `gh pr checks … --watch`, `gh run watch`, a `sleep` over 60 seconds, and a pause of 10 seconds or more before a read of CI or of the pull request's state, and says so\./, why);
  for (const waits of WAITS_ON_CI) assert.equal(waits.test(brief), false, `${why}: ${waits} is no instruction of the brief`);
}

test("A11-306: every review round ends at the push, as the last step of its steps, and tells the worker to wait for neither the checks on its push nor a second review", () => {
  const rounds = [
    ["approved", reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true })],
    ["feedback", review("New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice.")],
    ["asked", reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, asked: true })],
    ["stand-off", reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, standoff: true, feedback: "The reviewer is still not convinced at the same head." })],
  ] as const;
  for (const [why, brief] of rounds) {
    assertRoundEndsAtPush(why, brief);
  }
});

function assertRoundEndsAtPush(why: string, brief: string): void {
  assert.ok(brief.includes(END_AT_PUSH), `${why}: the round carries the rule word for word`);
  const steps = brief.slice(brief.indexOf("## What to do"), brief.indexOf("## When no check has started"));
  const last = steps.split("\n").findLast((line) => /^\d+\. /.test(line)) ?? "";
  assert.ok(last.includes("**End the round at the push.**"), `${why}: the last step ends the round at the push`);
  for (const waits of WAITS_ON_CI) assert.equal(waits.test(brief), false, `${why}: ${waits} is no instruction of the round`);
  assert.equal(/every check passed on (its|the) last commit/.test(brief), false, `${why}: reviewed does not wait for the checks of the push`);
}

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

test("A11-86: every review round runs the skill on the whole diff before its push when named, and none when absent", () => {
  const rounds: [string, Partial<Parameters<typeof reviewBriefText>[0]>][] = [
    ["approved", {}],
    ["feedback", { feedback: "New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice." }],
    ["asked", { asked: true }],
  ];
  for (const [name, over] of rounds) {
    const roundWith = (prReview?: string) => reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed,
      resumed: true, ...over, ...(prReview !== undefined && { prReview }) });
    assertReviewsBeforePush(name, roundWith);
  }
});

function assertReviewsBeforePush(name: string, roundWith: PrReviewText): void {
  const named = roundWith(PR_REVIEW);
  assert.ok(named.includes(`BEFORE you push, review the whole diff of each pull request, base to head: call the Skill tool with \`${PR_REVIEW}\``), `${name} round: the review`);
  assert.ok(named.includes("Then run the skill again, to review what changed. The hook refuses a push while a change is not as the skill last reviewed it"), `${name} round: the gate`);
  assert.equal(named.includes("Commit with a conventional commit message, and push. Never force-push."), false, `${name} round: the push step is the review's`);
  const absent = roundWith();
  assert.equal(absent.includes("Skill tool"), false, `${name} round: no review when none is named`);
  assert.ok(absent.includes("Commit with a conventional commit message, and push. Never force-push."), `${name} round: today's push step`);
  assert.equal(roundWith(), absent, `${name} round: no skill is absent`);
}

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

test("HEY-83: a feedback round is told to raise a finding it cannot meet as a session ask and not to end the round, with the outcome it writes", () => {
  const rounds = [review("New review feedback."), reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: reviewed, resumed: true, asked: true }),
    reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: reviewed, resumed: true, decisions: true })];
  for (const round of rounds) assertTellsOfUnmeetableFindings(round);
  assert.match(UNMEETABLE_FINDING, /is not a reason to end the round/);
  assert.ok(UNMEETABLE_FINDING.includes('"escalation": "contradicts"'));
  assert.ok(UNMEETABLE_FINDING.includes("Never write `reviewed`"));
  assert.equal(review().includes(UNMEETABLE_FINDING), false, "a person's approval answers no review yet");
});

function assertTellsOfUnmeetableFindings(brief: string): void {
  assert.ok(brief.includes(UNMEETABLE_FINDING));
  assert.ok(brief.includes('\n{ "kind": "working", '), "the working outcome is one the round may write");
  assert.match(brief, /A `reviewed` that pushes nothing and replies nothing on a pull request the reviewer still blocks is read as the round having stopped, and goes to a person\./);
  assert.equal(brief.includes("a review round) declares nothing"), false, "the escalation rule no longer says a review round cannot wait");
}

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

test("HEY-597: a review round states the command it is given to call the tool, and says nothing of one when it is given none", () => {
  const brief = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, toolCommand: "/node /tool/current/src/bin.ts" });
  assert.ok(brief.includes("Run this tool as `/node /tool/current/src/bin.ts <command>`, for example `/node /tool/current/src/bin.ts pr:open edit`."));
  assert.equal(review().includes("Run this tool as"), false);
});
