/** The worker's brief: its ticket, parent, files, checks, connectors, blockers, machine notes, screenshots and the steps of a stacked or repeated run. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Blocker, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { FAKE_TRACKER_WRITING } from "../../plugins/fakes/tracker.ts";
import { BREAK_CHECK_RULE } from "../brief-text/worker-rules/break-check-rule.ts";
import { ESCALATION_RULE } from "../decisions/escalation.ts";
import { clones, FINDING, READ, READ_LINE, REVIEWED_PR, ticket } from "./brief-fixture.ts";
import type { CaptureOption, DesignToolsOption, StepPosition, StepPositionCounted, TicketAttachments, TicketSnapshot } from "./worker-brief.types.ts";
import { batchPlanBriefText, briefText, planBriefText, publishBriefText, reviewBriefText, writerBriefText } from "./worker-files.ts";

const briefWithAttachments = (attachments: string[]) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments, clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });

const briefWithConnectors = (connectors?: string[]) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", connectors });

const briefWithBlockers = (blockers?: TicketSnapshot[]) =>
  briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers });

const briefWithBlockerSnapshots = (blockers: TicketSnapshot[]) =>
  briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers });

const briefWithNotes = (notes?: string) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", notes });

const briefWithDesignTools = (options: DesignToolsOption = {}) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", ...options });

const briefWithCapture = (options: CaptureOption = {}) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", ...options });

const briefWithSteps = (steps?: StepPosition[]) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], steps, clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });

const briefWithCountedSteps = (steps: StepPositionCounted[]) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], steps, clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });

test("the brief carries the ticket, every repository to choose from, the worktree command, the draft rule and the outcome file's path", () => {
  const brief = briefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", attachments: ["/state/tickets/NBF-1270/attachment-1.png"],
    clones, worktreeCommand: "/node /tool/src/bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  for (const part of [ticket.url, ticket.description, "`nbl-ui-netbox` at `/work/nbl-ui-netbox`", "`nbl-ui-platform-libs` at `/work/nbl-ui-platform-libs`",
    "/node /tool/src/bin.ts ticket:worktree <repo>", "/work/.tickets/NBF-1270/<repo>", "nbf-1270-refresh", "never commit or change branches in them",
    "/node /tool/src/bin.ts pr:open create --draft", "/state/tickets/NBF-1270/outcome.json", "attachment-1.png", "wrong-repo", "needs-human", "CLAUDE.md"]) {
    assert.ok(brief.includes(part), `the brief names ${part}`);
  }
});

test("a parent's description is quoted under its own heading, with its files, and a ticket without one has no such section", () => {
  const parentTicket = { ...ticket, key: "NBF-1200", title: "Feedback across the app", url: "https://linear.app/x/issue/NBF-1200",
    description: "Every button gives feedback.\n\n## Acceptance criteria\n\n- [ ] every app", parent: null } as Ticket;
  const brief = (parent?: TicketAttachments) =>
    briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], parent, clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const withParent = brief({ ticket: parentTicket, attachments: ["/d/parent/attachment-1-NBF-1200-0001-plan.md"] });
  for (const part of ["## The parent ticket\n\nNBF-1200: Feedback across the app", "https://linear.app/x/issue/NBF-1200", "Do only your ticket's part",
    "> Every button gives feedback.\n>\n> ## Acceptance criteria\n>\n> - [ ] every app", "### Files from NBF-1200", "`/d/parent/attachment-1-NBF-1200-0001-plan.md`"]) {
    assert.ok(withParent.includes(part), `the brief carries ${part}`);
  }
  assert.equal(withParent.match(/^## Acceptance criteria/m), null, "the parent's criteria never read as the worker's own");
  assert.equal(brief().includes("## The parent ticket"), false);
});

test("the ticket's files come with the order to read them first, and a ticket with none says so", () => {
  assert.ok(briefWithAttachments(["/d/attachment-1-NBF-1270-0001-plan.md"]).includes(
    "## Files from the ticket\n\nRead every file here before you start. A plan among them is the agreed approach, so follow it.\n\n- `/d/attachment-1-NBF-1270-0001-plan.md`"));
  assert.ok(briefWithAttachments([]).includes("## Files from the ticket\n\nNone.\n"));
});

test("before it commits, a fresh subagent reviews the diff for changed behaviour, and every claim in the body has an assertion run on the base", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const commit = brief.indexOf("Commit with a conventional commit message");
  const review = brief.indexOf("start a subagent that has not seen your reasoning");
  const claims = brief.indexOf("Check what your pull request body will claim.");
  assert.ok(review > 0 && review < commit, "the review comes before the commit");
  assert.ok(review < brief.indexOf("run the clean-code-review skill"), "behaviour first, then structure");
  assert.ok(claims > 0 && claims < commit);
  for (const part of ["read only", "give it that file and the diff's base", "a test that fails without the fix", "not a neighbouring value", "Run it on the base", "a fix must fail there", "a kept behaviour must pass there too", "say it is unchecked"]) {
    assert.ok(brief.includes(part), `the brief says ${part}`);
  }
  assert.match(brief, /\n5\. Commit with a conventional commit message\.\n6\. Push the branch/, "the steps stay numbered in order");
});

test("HEY-678: the subagent is given the diff as a file and reads it first, and a diff of records and docs alone starts none", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  for (const part of ["unless your diff changes only `.acceptance/`, `.changeset/` and markdown under `docs/`, start a subagent", "Write your diff, new files included, to a file in your ticket's folder",
    "give it that file and the diff's base", "read the diff first", "only the lines the diff cannot answer, such as the callers of what changed", "never a whole file by habit", "answer with its findings only"]) {
    assert.ok(brief.includes(part), `the brief says ${part}`);
  }
});

test("HEY-439: the step on the body's claims asks for break-check, before the commit and the pull request", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const [claimsStep] = /\n4\. Check what your pull request body will claim\..*/.exec(brief) ?? [""];
  assert.ok(claimsStep.endsWith(BREAK_CHECK_RULE), "step 4 carries the rule");
});

test("the worker checks its diff against every criterion and binding decision before it commits", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const check = brief.indexOf("Check your diff against what was asked.");
  assert.ok(check > 0, "the brief has the check");
  assert.ok(check < brief.indexOf("Commit with a conventional commit message"), "it comes before the commit, so what it finds is fixed in it");
  for (const part of ["each acceptance criterion in the ticket", "its parent's description and its parent's files", "say which and why in the pull request body"]) {
    assert.ok(brief.includes(part), `the check names ${part}`);
  }
});

test("the connectors a machine allows are named in the brief, and a machine that allows none adds no section", () => {
  assert.match(briefWithConnectors(["^mcp__claude_ai_Linear__(get|list)_"]), /## Connectors\n\nThis machine lets you call the connector tools whose names match `\^mcp__claude_ai_Linear__\(get\|list\)_`\. .*the tickets that block it/);
  assert.equal(briefWithConnectors().includes("## Connectors"), false);
  assert.equal(briefWithConnectors([]).includes("## Connectors"), false);
});

test("a ticket that waited names each blocker, its status and its pull requests, and one that waited on none has no such section", () => {
  const text = briefWithBlockers([{ key: "NBF-1944", state: "started", status: "In Review", pulls: { "https://github.com/o/libs/pull/8": "merged" } }, { key: "NBF-1", state: "completed", status: "Done", pulls: {} }]);
  assert.match(text, /- NBF-1944, In Review: https:\/\/github\.com\/o\/libs\/pull\/8 \(merged\)\n- NBF-1, Done: no pull request linked/);
  assert.match(text, /`gh release list --repo <owner>\/<repo>`/);
  assert.equal(briefWithBlockers().includes("## Tickets that blocked this one"), false);
  assert.equal(briefWithBlockers([]).includes("## Tickets that blocked this one"), false);
});

test("A11-497: a canceled or duplicate blocker is named apart, as one the ticket did not wait for, and never as one it waited until done", () => {
  const mixed = briefWithBlockerSnapshots([{ key: "NBF-1", state: "completed", status: "Done", pulls: {} }, { key: "NBF-2", state: "canceled", status: "Canceled", pulls: {} }, { key: "NBF-3", state: "duplicate", status: "Duplicate", pulls: {} }]);
  assert.match(mixed, /This ticket waited until each of these was done:\n\n- NBF-1, Done: no pull request linked\n/);
  assert.match(mixed, /This ticket did not wait for these, because they will never finish\. Do not rely on their work:\n\n- NBF-2, Canceled\n- NBF-3, Duplicate\n/);
  const onlyGone = briefWithBlockerSnapshots([{ key: "NBF-2", state: "canceled", status: "Canceled", pulls: {} }]);
  assert.ok(onlyGone.includes("## Tickets that blocked this one"));
  assert.equal(onlyGone.includes("waited until each"), false, "nothing it waited for");
  assert.equal(onlyGone.includes("gh release list"), false, "and no release to check");
});

test("the machine's notes join the brief under their own heading, and a machine with none adds no heading", () => {
  assert.ok(briefWithNotes("Start apps with `npm run dev:atomic`.\n").includes("## On this machine\n\nStart apps with `npm run dev:atomic`.\n\n## The outcome file"));
  assert.equal(briefWithNotes().includes("## On this machine"), false);
  assert.equal(briefWithNotes("  \n").includes("## On this machine"), false, "an empty notes file adds nothing");
});

test("the brief asks for screenshots of a visible change, with the machine's own tools or a stated gap", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /when the change is visible, shows it/);
  assert.match(brief, /"Screenshot pending"/);
  assert.equal(brief.includes("no browser"), false, "a worker may have one: the machine says how in its notes");
});

test("the brief tells the worker that a person may answer it after it hands the ticket back, and that it then writes a new outcome", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /A person may answer you here after a `needs-human` or `wrong-repo` outcome\. If one does, carry on with what they said, and write the outcome file again/);
});

test("both briefs tell a worker to stop for a person when a skill they name is missing, not to follow a copy of it", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { a: "/a" }, worktreeCommand: "wt", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  for (const brief of [work, plan, batch]) {
    assert.match(brief, /If a skill this brief names is not available in this session, write a `needs-human` outcome naming it, rather than following a copy of its files\./);
  }
});

test("A11-174, A11-209: every unattended brief says to guard variable paths with ${VAR:?}, and that its subagents inherit the rule", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { a: "/a" }, worktreeCommand: "wt", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  const review = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: [], resumed: true });
  const publish = publishBriefText({ dir: "/d", prs: [], run: "r" });
  const writer = writerBriefText({ run: "write {request}", request: "a ticket", mode: "quick", placement: "auto", form: {}, clones: { a: "/a" }, dir: "/d", pickTeam: null, writing: FAKE_TRACKER_WRITING });
  const rule = "Claude Code still asks a person before some commands even with permissions bypassed, for example an `rm` on a path built from a variable that could be empty. Nobody answers on an unattended run. Always guard variable paths: `rm -rf \"${DIR:?}/x\"`, never `rm -rf $DIR/x`."
    + " The subagents you start inherit these rules, so tell them. Every delete names an explicit path guarded with `${VAR:?}`, never a bare `*` after `cd`.";
  const briefs = Object.entries({ work, plan, batch, review, publish, writer });
  for (const [name, brief] of briefs) assert.ok(brief.includes(`## Commands that stall an unattended run\n\n${rule}`), `${name} carries the rule, with no host notes passed`);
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

test("step 7 has a worker decline a design check by default, and do it on a machine with design tools", () => {
  for (const text of [briefWithDesignTools(), briefWithDesignTools({ designTools: false })]) {
    assert.match(text, /7\. If a design gate asks for a design check, decline it with "unattended worker, no design tool access"/);
    assert.doesNotMatch(text, /do it: read the design's values/);
  }
  const done = briefWithDesignTools({ designTools: true });
  assert.match(done, /7\. If a design gate asks for a design check, do it: read the design's values with the design tool, measure your result in the running app, look at the design node/);
  assert.match(done, /Decline it only when a design tool call is refused, quoting the refusal in the pull request body\./);
  assert.doesNotMatch(done, /no design tool access/);
});

test("step 5a has a worker capture a changed page before step 6 opens the pull request, only on a machine that can capture", () => {
  for (const text of [briefWithCapture(), briefWithCapture({ capture: false })]) assert.doesNotMatch(text, /ticket:capture/, "a machine that cannot capture is not told to");
  const capturing = briefWithCapture({ capture: true });
  assert.ok(capturing.indexOf("\n5a. ") > capturing.indexOf("\n5. "), "5a follows the commit step");
  assert.ok(capturing.indexOf("\n5a. ") < capturing.indexOf("\n6. Push the branch"), "5a comes before the step that opens the pull request");
  assert.match(capturing, /^5a\. If your change alters what a page of the board looks like, capture each such page before you open the pull request in step 6: from the root of your atomaut worktree, run `pnpm --dir ui install --frozen-lockfile --ignore-scripts && pnpm ui:build && node src\/bin\.ts ticket:capture <route> --size 1280x800 --out \/d\/captures\/`/m);
  assert.doesNotMatch(capturing, /run `atomaut ticket:capture <route>/, "the installed release would show the released page");
  const expected = [/`\/settings\/models` for the Settings page/, /Commit each PNG as `\.acceptance\/captures\/<name>\.png` on your branch/,
    /\]\(https:\/\/github\.com\/<owner>\/<repo>\/blob\/<head sha>\/\.acceptance\/captures\/<name>\.png\?raw=true\)/, /Do not end `needs-human` to ask a person to look at the page/];
  for (const pattern of expected) assert.match(capturing, pattern);
});

test("A11-168: the brief of a next step lists the merged steps and their pull requests, says which step it does, and a first step's brief has no such section", () => {
  const next = briefWithSteps([{ step: 1, of: 9, prs: ["https://github.com/a11ign/agent-org/pull/1811"] }, { step: 2, of: 9, prs: ["https://github.com/a11ign/agent-org/pull/1812", "https://github.com/a11ign/control/pull/9"] }]);
  for (const part of ["## Steps already merged", "- step 1 of 9: https://github.com/a11ign/agent-org/pull/1811", "- step 2 of 9: https://github.com/a11ign/agent-org/pull/1812, https://github.com/a11ign/control/pull/9",
    "This run does step 3 of 9, and only that step.", "git fetch origin && git merge origin/<the repository's default branch>", "open a NEW pull request", "Do not push to the merged pull request"]) {
    assert.ok(next.includes(part), `the next step's brief says ${part}`);
  }
  assert.equal(briefWithSteps().includes("## Steps already merged"), false);
  assert.equal(briefWithSteps([]).includes("## Steps already merged"), false);
});

test("the worker brief and the review-round brief carry the ticket text as read at start, with its updatedAt", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", read: READ });
  assert.ok(work.includes(`## The ticket\n\n${ticket.url}\n\n${READ_LINE}\n\n${ticket.description}`), "the work brief says when the text was read and last updated, above the text");
  const round = reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: REVIEWED_PR, resumed: true, read: READ });
  assert.ok(round.includes(`## The ticket\n\n${ticket.url}\n\n${READ_LINE}\n\n> ${ticket.description}`), "the review round carries the description, quoted, and not only the address");
});

test("the worker brief names the findings files too, in its section on the tickets that blocked it, for a ticket queued with no planning", () => {
  const blocker: Blocker = { key: "A11-165", state: "completed", status: "Done", pulls: { [FINDING.url]: "merged" } };
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], blockers: [blocker], clones, worktreeCommand: "w", prOpenCommand: "p", findings: [FINDING] });
  assert.ok(brief.includes(`What their merged pull requests found is saved in these files. Read each: it may change how this ticket is worked.\n\n- \`${FINDING.file}\` (A11-165, #3)`));
  assert.equal(briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], blockers: [blocker], clones, worktreeCommand: "w", prOpenCommand: "p" }).includes("What their merged pull requests found"), false);
});

test("A11-173: a counted step's brief says the board counted it and asks for step N of M", () => {
  const counted = briefWithCountedSteps([{ step: 2, of: 9, prs: ["https://github.com/a11ign/agent-org/pull/1816"], counted: true }]);
  assert.ok(counted.includes("- step 2 of 9: https://github.com/a11ign/agent-org/pull/1816 (counted by the board: the Partial line named no step)"), "the merged step is marked");
  assert.ok(counted.includes("This run does step 3 of 9, and only that step."));
  assert.ok(counted.includes("The Partial line of step 2's pull request named no step, so the board counted it as step 2 of 9. Check the merged pull requests above against the plan before you start, do the first step none of them did, and name it `step <N> of <M>` in your `Partial:` line."));
  const named = briefWithCountedSteps([{ step: 2, of: 9, prs: ["https://github.com/a11ign/agent-org/pull/1816"] }]);
  assert.equal(named.includes("counted"), false, "a step the declaration named says nothing of counting");
});

test("HEY-392: the brief marks a clone the board cannot push to, and no other", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p", unpushable: { "nbl-ui-netbox": "other/netbox" } });
  assert.ok(brief.includes("`nbl-ui-netbox` at `/work/nbl-ui-netbox` (this board cannot push to it: if the fix belongs there, make no worktree and write a `wrong-repo` outcome naming other/netbox)\n"));
  assert.ok(brief.includes("`nbl-ui-platform-libs` at `/work/nbl-ui-platform-libs`\n"));
});
