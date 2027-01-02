/** The pull request a worker opens: draft or ready, its closing keyword, its pre-PR review and lint, the version of the ticket it was worked against, and the stack it builds on. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import type { Blocker } from "../../plugins/contracts/tracker-records.types.ts";
import type { StepBase } from "../board-view/steps/plan-steps.types.ts";
import { outcomeExamples } from "../ticket-source/outcome.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { briefWith, clones, PR_REVIEW, READ, reviewed, ticket } from "./brief-fixture.ts";
import { draftPullRequestStep, readyPullRequestStep } from "./work-pull-request-steps.ts";
import { briefText, reviewBriefText } from "./worker-files.ts";

const STEP_ONE = "https://github.com/o/nbl-ui-netbox/pull/11";

test("a run stacked on its blockers is told to branch from one, to open no pull request until it merged, and say which, and they leave the waited-on list", () => {
  const draft = "https://github.com/o/nbl-ui-netbox/pull/12";
  const blockers: Blocker[] = [{ key: "NBF-1", state: "started", status: "In Review", branch: "nbf-1-fit", pulls: { [draft]: "open" as const } },
    { key: "NBF-5", state: "completed", status: "Done", pulls: {} }];
  const text = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "node bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers,
    stackedOn: [{ key: "NBF-1", url: draft, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head: null }] });
  for (const part of ["## Stack on the work you wait for", "Each has its branch pushed to `nbl-ui-netbox`", `- NBF-1: ${draft}, on branch \`nbf-1-fit\``,
    "`node bin.ts ticket:worktree nbl-ui-netbox --from <branch>`", "`gh pr view <its pull request url> --json headRefName`", "or on the last one listed when the plan does not say",
    "Run no `gh stack` command: the hook refuses them all.", "which branch, and which pull request if there is one, yours was built on"]) {
    assert.ok(text.includes(part), part);
  }
  assert.match(text, /This ticket waited until each of these was done:\n\n- NBF-5, Done: no pull request linked\n/, "only the blockers it waited for");
  assert.equal(briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" }).includes("## Stack on"), false);
});

test("A11-106: the stack section says pull request, not draft pull request, and tells a stacked worker to expect a stale base", () => {
  const draft = "https://github.com/o/nbl-ui-netbox/pull/12";
  const blockers: Blocker[] = [{ key: "NBF-1", state: "started", status: "In Review", branch: "nbf-1-fit", pulls: { [draft]: "open" as const } }];
  const text = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "node bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers,
    stackedOn: [{ key: "NBF-1", url: draft, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head: null }] });
  assert.ok(text.includes("take the pull request step below as written, with no `--base`"), "the pull request is opened as every run opens one, with no base named (HEY-184)");
  assert.equal(text.includes("gh pr create --draft"), false, "and never with `gh` itself");
  assert.equal(text.includes("draft pull request"), false, "no draft in the stack section");
  assert.ok(text.includes("6. Only if your pull request was already open while the one it builds on was still open: once that one has merged, atomaut retargets yours to the default branch itself."), "the worker is told atomaut moves a stale base");
  assert.ok(text.includes("That is expected, not a failure: do not retarget, rebase, push or merge to fix it."), "and that a stale base is not a failure");
});

test("A11-248: a stacked worker is told atomaut merges the default branch into its pull request after the one below merged, and what a conflict round asks of it", () => {
  const draft = "https://github.com/o/nbl-ui-netbox/pull/12";
  const blockers: Blocker[] = [{ key: "NBF-1", state: "started", status: "In Review", branch: "nbf-1-fit", pulls: { [draft]: "open" as const } }];
  const text = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "node bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers,
    stackedOn: [{ key: "NBF-1", url: draft, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head: null }] });
  assert.ok(text.includes("It then merges the default branch into yours. If that conflicts, you get a conflict round that names the pull request that merged: merge the default branch in, keep both changes, re-run the checks and push."));
});

test("A11-238: a stacked worker is told a stacked step needs no person to merge, that the arm bot merges it up to its own pull request, and never to unstack", () => {
  const draft = "https://github.com/o/nbl-ui-netbox/pull/12";
  const blockers: Blocker[] = [{ key: "NBF-1", state: "started", status: "In Review", branch: "nbf-1-fit", pulls: { [draft]: "open" as const } }];
  const options = { ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "node bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers,
    stackedOn: [{ key: "NBF-1", url: draft, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head: null }] };
  const text = briefText(options);
  assert.ok(text.includes("7. Only for such an already open stack: a stacked step needs no person to merge: once your pull request is approved, its required checks are green and the ones below it have merged, the arm bot merges it with GitHub's stack merge, up to yours and no further, and the board hands it back to the arm bot when needed."),
    "no person merges a stacked step, and the stack merge stops at the worker's own pull request");
  assert.ok(text.includes("Never unstack a stack, since another ticket builds on it: `gh stack unstack` is the person's, and the hook refuses it."), "a worker never unstacks");
  assert.ok(text.includes("3. Run no `gh stack` command: the hook refuses them all."), "item 3's rule stays, and now covers the link too");
  assert.equal(briefText({ ...options, stackedOn: undefined }).includes("a stacked step needs no person to merge"), false, "a worker with nothing stacked under it is told nothing of the stack merge");
});

test("A11-116: a stacked run whose blocker has no pull request yet is told its branch is pushed, branches from it, and never rebases it", () => {
  const head = "c".repeat(40);
  const blockers: Blocker[] = [{ key: "NBF-1", state: "started", status: "In Progress", branch: "nbf-1-fit", head, pulls: {} }];
  const text = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "node bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers,
    stackedOn: [{ key: "NBF-1", url: null, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head }] });
  assert.ok(text.includes("- NBF-1: its branch `nbf-1-fit` is pushed in `nbl-ui-netbox`; there is no pull request yet"), "the base is named by its pushed branch");
  assert.ok(text.includes("`node bin.ts ticket:worktree nbl-ui-netbox --from <branch>`"), "the worktree is made from the branch");
  assert.ok(text.includes("`git ls-remote origin <branch>`"), "the branch is checked on the remote when there is no pull request");
  assert.ok(text.includes("with no `--base`"), "the pull request is based on the default branch (HEY-184)");
  const named = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p", repo: "agent-org" });
  assert.ok(named.includes("The ticket's plan, project or an earlier run names `agent-org`, so its work lands there unless it belongs in another of these repositories"), "the repository the ticket is placed in is the default the worker is told");
  assert.equal(briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p" }).includes("an earlier run names"), false, "no repository, no line");
  assert.equal(text.includes("has an open pull request"), false, "it never says the base has an open pull request");
  assert.equal(text.includes("gh stack link"), false, "no link is asked for: the hook refuses it (HEY-184)");
  assert.ok(text.includes("Never rebase it, merge it in, or force-push"), "the worker never rebases the branch it builds on");
  assert.ok(text.includes("atomaut merges that branch into yours for you after you stop"), "atomaut does the merge");
  assert.ok(text.includes("that round merges the branch in by hand"), "a conflict is the worker's to merge by hand");
});

test("HEY-529: a stacked worker opens its pull request only once the one it builds on has merged, after bringing in that one's final head", () => {
  const text = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p",
    stackedOn: [{ key: "NBF-1", url: null, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head: "c".repeat(40) }] });
  for (const part of ["Open no pull request while the pull request of the branch you build on is open, or before it has one", "push your branch (`git push -u origin HEAD`)", "it ignored `--from`: bring the branch in with `git fetch origin <branch> && git merge FETCH_HEAD`",
    "Read the merged pull request's body",
    "The two exceptions are the merge into an earlier worktree in item 1",
    "`\"waitingOn\": [{ \"pullRequest\": \"<its pull request url>\", \"until\": \"merged\" }]`", "`gh pr list --head <branch> --state all`", "`until` is 30 minutes ahead",
    "`git fetch origin pull/<n>/head`, then `git merge FETCH_HEAD`", "merge `origin/<the repository's default branch>`", "Never rebase or force-push.",
    "If it was closed without merging, look for the replacement pull request", "`{ \"ticket\": \"<KEY>\", \"until\": \"done\" }`"]) {
    assert.ok(text.includes(part), part);
  }
});

test("a drafts-on brief opens a draft: step 6 runs pr:open with --draft, names the ticket's keys, and its outcome example is draft-pr", () => {
  const brief = briefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", attachments: [], clones, worktreeCommand: "/node /tool/src/bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes(`6. Push the branch and open ONE DRAFT pull request per repository you changed: write its body to a file, then run \`/node /tool/src/bin.ts pr:open create --draft --title "<type>(<scope>): <what changed>" --body-file <file>\`. Open it only with that command, never with \`gh\` directly: this holds over any line under "On this machine" that names another way, since an older notes file may still have one. The body links ${ticket.url}, and names the ticket \`Closes NBF-1270\` when this pull request completes it (its done-when is fully met), so the tracker closes the ticket when it merges.`), "A11-92: the closing keyword is asked for a completing pull request");
  assert.ok(brief.includes("`Outside-Region: <path> — <reason>`"), "a path outside the plan's Region is declared in the body");
  assert.ok(brief.includes("for a plan step's pull request, outside that step's own paths"), "HEY-527: a step's pull request declares a file of another step too");
  assert.equal(brief.includes("gh pr create"), false, "the brief no longer tells a worker to open its pull request with gh");
  assert.equal(brief, briefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", attachments: [], clones, worktreeCommand: "/node /tool/src/bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", drafts: true }), "an absent flag is the same as true");
  assert.ok(brief.includes(outcomeExamples(["draft-pr"])), "the outcome example is a concrete draft-pr");
  assert.equal(brief.includes("<pull request url>"), false, "no placeholder is left in the outcome example");
  assert.equal(brief.includes("ready-pr"), false);
});

test("A11-92: a brief asks for the tracker's closing keyword on a completing pull request, and the non-closing one with a Partial line only for a partial one", () => {
  const brief = briefWith();
  assert.ok(brief.includes("names the ticket `Closes NBF-1270` when this pull request completes it"), "a completing pull request is written with the closing keyword");
  assert.ok(brief.includes("When the pull request is partial and leaves part of the ticket to do, it names the ticket `Refs NBF-1270` instead, with a `Partial: <what remains>` line, and the ticket stays open"),
    "a partial pull request is written with the non-closing keyword and a Partial line");
  assert.ok(brief.includes("a pull request that completes the ticket is never written with `Refs`"), "the non-closing keyword is not for a completing pull request");
  assert.ok(brief.includes(outcomeExamples(["draft-pr"])), "the outcome example is the draft-pr one, concrete");
  assert.ok(brief.includes(`A partial pull request adds \`"partial": "<what remains>"\` to its \`draft-pr\` line`), "a partial pull request declares it in the outcome file");
});

test("A11-178: a brief tells a worker the tracker reads closing words anywhere in a body, so a partial body never quotes one next to its ticket's key, and names the words", () => {
  const brief = briefWith();
  assert.ok(brief.includes("The tracker also completes the ticket on merge when it reads any of `closes`, `close`, `closed`"), "the closing words are named, starting with the closing keyword");
  assert.ok(brief.includes("followed by a ticket key ANYWHERE in the body, code spans and quoted examples included, whatever else the body says: a partial body never writes one next to the ticket's key, even to quote it, "
    + "and describes the example in words instead (\"the closing keyword followed by the key\")."));
  const custom = briefWith({ keywords: { closing: "Resolves", nonClosing: "Relates" } });
  assert.ok(custom.includes("reads any of `resolves` followed by a ticket key ANYWHERE"), "a tracker that names no other closing word is briefed with its closing keyword alone");
});

test("A11-92: a source with its own keywords is briefed with them, and not with Closes and Refs", () => {
  const brief = briefWith({ keywords: { closing: "Resolves", nonClosing: "Relates" } });
  assert.ok(brief.includes("names the ticket `Resolves NBF-1270` when this pull request completes it"), "the source's closing word");
  assert.ok(brief.includes("it names the ticket `Relates NBF-1270` instead, with a `Partial: <what remains>` line"), "the source's non-closing word");
  assert.equal(brief.replaceAll("Closes: none", "").includes("Closes"), false, "not the default closing word, but for the code host's own `Closes: none` line (HEY-185)");
  assert.equal(brief.includes("Refs"), false, "not the default non-closing word");
  assert.equal(briefWith().includes("Resolves"), false, "and the default brief names neither");
});

test("a drafts-off brief opens a ready pull request: its command has no --draft, and its outcome example is ready-pr", () => {
  const brief = briefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", attachments: [], clones, worktreeCommand: "/node /tool/src/bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", drafts: false });
  assert.ok(brief.includes("6. Push the branch and open ONE READY pull request per repository you changed: write its body to a file, then run `/node /tool/src/bin.ts pr:open create --title \"<type>(<scope>): <what changed>\" --body-file <file>`."));
  assert.equal(brief.includes("--draft"), false, "no draft anywhere in the brief");
  assert.ok(brief.includes(outcomeExamples(["ready-pr"])), "the outcome example is a concrete ready-pr");
  assert.equal(brief.includes("draft-pr"), false);
});

test("A11-86: with tickets.prReview named, the brief runs that skill on the whole diff after the last commit and before any push or pull request, and the body records it", () => {
  const brief = briefWith({ prReview: PR_REVIEW });
  const commit = brief.indexOf("5. Commit with a conventional commit message. Then, BEFORE you push or open a pull request, review your whole diff");
  assert.ok(commit > 0, "step 5 carries the review");
  assert.ok(brief.includes(`call the Skill tool with \`${PR_REVIEW}\` on \`git diff <the repository's default branch>...HEAD\` and anything uncommitted.`), "the skill, on the whole diff");
  assert.ok(brief.includes("Gather every finding, fix them together, re-run the repository's tests, typecheck and lint once, and commit once."), "the tests, typecheck and lint are re-run after a fix");
  assert.ok(brief.includes("Then run the skill again, to review what changed. The hook refuses a push or a pull request while a change is not as the skill last reviewed it"), "the gate is named");
  assert.ok(brief.indexOf("6. Push the branch and open ONE DRAFT") > commit, "the pull request comes after the review");
  assert.ok(brief.includes(`carries the line \`Pre-PR review: ${PR_REVIEW} ran on the whole diff; it changed: <what, or nothing>\`, and, when the change is visible`), "the body records that the review ran");
  assert.equal(brief.includes("Then run the clean-code-review skill on your diff"), false, "step 2 no longer carries the old sentence: step 5 does");
});

test("A11-95: the brief asks for lint beside the install, test and typecheck, and a fix is re-linted before it is pushed (the pre-PR step and a round's push)", () => {
  const brief = briefWith({ prReview: PR_REVIEW });
  assert.ok(brief.includes("use the install, test, typecheck and lint commands they give"), "the install line names lint");
  assert.ok(brief.includes("re-run the repository's tests, typecheck and lint once, and commit once."), "step 5 re-runs lint after a fix");
  const round = reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true, prReview: PR_REVIEW });
  assert.ok(round.includes("fix them together, re-run the repository's tests, typecheck and lint once, and commit once."), "a round re-runs lint after a fix");
  assert.equal(briefWith({}).includes("re-run the repository's tests, typecheck and lint"), false, "the step 5 sentence is the review's; with no review named, step 5 is the bare commit");
});

test("A11-86: with no pre-PR review named, the brief is today's, byte for byte, whether the argument is null or not passed", () => {
  const today = briefWith();
  assert.equal(briefWith({}), today);
  assert.equal(briefWith({ prReview: undefined }), today);
  assert.ok(today.includes("Then run the clean-code-review skill on your diff and fix what it finds."), "POSITIVE CONTROL: today's step 2 sentence stays");
  assert.ok(today.includes("\n5. Commit with a conventional commit message.\n6. Push the branch"), "today's step 5 stays");
  assert.equal(today.includes("Pre-PR review:"), false);
});

test("the worker brief asks for the pull request body to say which version of the ticket the work was done against, so a reviewer who reads only the pull request can tell", () => {
  const work = (read?: typeof READ) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", read });
  assert.ok(work(READ).includes("`Worked against the ticket as updated 2026-10-21T09:30:00.000Z`"));
  assert.equal(work().includes("Worked against the ticket"), false, "no updatedAt, no line to copy");
  assert.equal(work(ticketReadOf({ description: "x" }, 1)).includes("Worked against the ticket"), false);
});

/** Asserts that `brief` keeps the machine's `notes` and that its step 6 rules out any other way to open the pull request than its command. */
function assertOnlyPrOpen(brief: string, notes: string) {
  assert.ok(brief.includes(notes), "the machine's notes are still in the brief as they are");
  assert.match(brief, /^6\. .*--body-file <file>`\. Open it only with that command, never with `gh` directly: this holds over any line under "On this machine" that names another way, since an older notes file may still have one\. The body links /m);
}

test("HEY-423: step 6 says the pull request is opened only with pr:open, over an older machine note that names gh, on a drafts and a ready brief", () => {
  const notes = "- **Opening a pull request:** use `gh pr create`, ready and not draft.";
  const options = { ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", notes };
  assertOnlyPrOpen(briefText({ ...options, drafts: true }), notes);
  assertOnlyPrOpen(briefText({ ...options, drafts: false }), notes);
});

test("HEY-561: the step that opens the pull request says when to hold it, whether pull requests are opened ready or as drafts", () => {
  const given = { ticket: { key: "NBF-1", url: "https://linear.app/x/issue/NBF-1" }, prOpenCommand: "pr:open", prReview: null, keywords: DEFAULT_KEYWORDS } as unknown as Parameters<typeof readyPullRequestStep>[0];
  for (const step of [readyPullRequestStep(given), draftPullRequestStep(given)]) {
    assert.match(step, /must not merge until something else has happened, open it with `--hold "<what it waits for>"`/);
    assert.match(step, /Never use it for unfinished work/);
  }
});

/** A brief of step 2, stacked on step 1's open pull request, on the `machine` that keeps drafts or does not. */
const stackedStepBrief = (machine: Pick<Parameters<typeof briefText>[0], "drafts">): string => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", ...machine,
  steps: [{ step: 1, of: 2, prs: [STEP_ONE], open: true }], stepBase: { step: 1, repo: "nbl-ui-netbox", url: STEP_ONE, branch: "nbf-1270-step", head: null } });

/** Asserts that the stacked step's brief `text` holds the pull request until step 1's has merged, and then opens it as every run does. */
function assertWaitsThenOpens(text: string): void {
  assert.equal(text.includes("gh pr create"), false, "no `gh` command opens it");
  for (const part of [`2. Open no pull request while step 1's pull request ${STEP_ONE} is open`, "Never push to step 1's pull request or its branch.",
    "Its review and its checks are not yours to answer either: if the board tells you of one, keep waiting.",
    "push your branch (`git push -u origin HEAD`)", `\`"waitingOn": [{ "pullRequest": "${STEP_ONE}", "until": "merged" }]\`, and an \`until\` time.`,
    "Once it has merged, bring in its final head (`git fetch origin pull/<n>/head`, then `git merge FETCH_HEAD`), then `git fetch origin` and merge `origin/<the repository's default branch>`.",
    "Re-run the checks, then take the pull request step below as written, with no `--base`",
    `4. Say in your pull request body that it was built on step 1's pull request ${STEP_ONE}.`,
    "The one exception is the merge of its final head in item 2 once it has merged.",
    "6. Only if your pull request was already open while step 1's was still open: once that one has merged, atomaut retargets yours",
    "7. Only if your pull request was already open while step 1's was still open: a stacked step needs no person to merge"]) {
    assert.ok(text.includes(part), part);
  }
  assert.match(text, /^6\. Push the branch and open ONE (DRAFT|READY) pull request.*pr:open create/m, "the pull request step is pr:open's");
}

test("HEY-567: a step stacked on an open one opens no pull request until that one merged, then takes the pull request step, on a drafts and a ready brief", () => {
  assertWaitsThenOpens(stackedStepBrief({ drafts: true }));
  assertWaitsThenOpens(stackedStepBrief({ drafts: false }));
});

test("HEY-567: a stacked step whose base was closed looks for the replacement, and never waits on its own ticket to be done", () => {
  const text = stackedStepBrief({ drafts: true });
  assert.ok(text.includes("If it was closed without merging, look for the replacement pull request of step 1, and wait for that one the same way. If there is none, end with a `working` outcome whose `waitingOn` is a sentence saying what you wait for and whose `until` is 30 minutes ahead, then look again."));
  assert.equal(text.includes(`"until": "done" }`), false, "step 1 belongs to this ticket, so a wait for it to be done never ends");
});

/** What a retried step 2 reads of the work an earlier worker left, when its step base is `base` changed by `over`. */
const retriedStepBrief = (over: Partial<StepBase>): string => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p",
  steps: [{ step: 1, of: 3, prs: [STEP_ONE] }], stepBase: { step: 1, repo: "nbl-ui-netbox", url: STEP_ONE, branch: "nbf-1270-step", head: null, started: true, ended: "merged", ...over } });

test("HEY-567: a new worker of a started stacked step is told, once the step below merged, to keep the earlier work and bring in that step's final head", () => {
  const text = retriedStepBrief({});
  assert.ok(text.includes(`An earlier worker of this run may have built step 2 on step 1's branch before its pull request ${STEP_ONE} merged. If your worktree is on \`<the ticket's branch>-step-2\`, keep that work: before you go on, bring in its final head`));
  assert.ok(text.includes("Open a pull request from that branch if it has none."));
});

test("HEY-567: a step that never started stacked, one whose base was closed, and a later step are told of no earlier stacked work", () => {
  for (const over of [{ started: undefined }, { ended: "closed" as const }, { step: 0 }]) {
    assert.equal(retriedStepBrief(over).includes("An earlier worker of this run may have built"), false, JSON.stringify(over));
  }
});

test("HEY-567: a stacked step whose base was closed unmerged is not told the steps merged, and an open one reads as still in review", () => {
  const closed = retriedStepBrief({ ended: "closed" });
  assert.equal(closed.includes("These steps are merged already"), false, "step 1 did not merge");
  assert.ok(closed.includes("while the pull request of step 1 was in review (it has since been closed without merging), and built you"));
  assert.ok(closed.includes(`- step 1 of 3, closed without merging: ${STEP_ONE}`));
  assert.ok(closed.includes("If it was closed without merging, look for the replacement pull request of step 1"));
  assert.ok(stackedStepBrief({ drafts: true }).includes("while the pull request of step 1 is still in review, and built you"));
});

test("HEY-567: only the step whose own pull request was closed reads as closed in the stacked step's list", () => {
  const merged = "https://github.com/o/nbl-ui-netbox/pull/10";
  const listOf = (ended: "closed" | undefined): string => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p",
    steps: [{ step: 1, of: 3, prs: [merged] }, { step: 2, of: 3, prs: [STEP_ONE], open: true }], stepBase: { step: 2, repo: "nbl-ui-netbox", url: STEP_ONE, branch: "nbf-1270-step-2", head: null, ended } });
  assert.ok(listOf("closed").includes(`- step 1 of 3, merged: ${merged}\n- step 2 of 3, closed without merging: ${STEP_ONE}`));
  assert.ok(listOf(undefined).includes(`- step 1 of 3, merged: ${merged}\n- step 2 of 3, open, in review: ${STEP_ONE}`));
});
