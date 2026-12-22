// no-token: gh -- pure builders
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOVE_RULE } from "./after-merge-move.ts";
import { AFTER_MERGE_CHECKS_RULE } from "./after-merge/plan-section.ts";
import { BLOCKED_BY_RULE } from "./plan-blockers.ts";
import { outcomeExamples } from "./outcome.ts";
import {
  batchPlanBriefText, briefText, firstPrompt, planBriefText, publishBriefText, reviewBriefText,
  reviewPrompt, workerFlags, workerSettings, writerBriefText,
} from "./worker-files.ts";
import type { Blocker, Ticket } from "./source.ts";
import { FAKE_TRACKER_WRITING } from "../plugins/fakes/tracker.ts";
import {
  briefWith, clones, review, reviewed, rulesBriefs, ticket,
} from "./worker-files.test.support.ts";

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
  const brief = (parent?: { ticket: Ticket; attachments: string[] }) =>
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
  const brief = (attachments: string[]) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments, clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief(["/d/attachment-1-NBF-1270-0001-plan.md"]).includes(
    "## Files from the ticket\n\nRead every file here before you start. A plan among them is the agreed approach, so follow it.\n\n- `/d/attachment-1-NBF-1270-0001-plan.md`"));
  assert.ok(brief([]).includes("## Files from the ticket\n\nNone.\n"));
});

test("before it commits, a fresh subagent reviews the diff for changed behaviour, and every claim in the body has an assertion run on the base", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const commit = brief.indexOf("Commit with a conventional commit message");
  const review = brief.indexOf("start a subagent that has not seen your reasoning");
  const claims = brief.indexOf("Check what your pull request body will claim.");
  assert.ok(review > 0 && review < commit, "the review comes before the commit");
  assert.ok(review < brief.indexOf("run the clean-code-review skill"), "behaviour first, then structure");
  assert.ok(claims > 0 && claims < commit);
  for (const part of ["read only", "give it your diff and its base", "a test that fails without the fix", "not a neighbouring value", "Run it on the base", "a fix must fail there", "a kept behaviour must pass there too", "say it is unchecked"]) {
    assert.ok(brief.includes(part), `the brief says ${part}`);
  }
  assert.match(brief, /\n5\. Commit with a conventional commit message\.\n6\. Push the branch/, "the steps stay numbered in order");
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
  const brief = (connectors?: string[]) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", connectors });
  assert.match(brief(["^mcp__claude_ai_Linear__(get|list)_"]), /## Connectors\n\nThis machine lets you call the connector tools whose names match `\^mcp__claude_ai_Linear__\(get\|list\)_`\. .*the tickets that block it/);
  assert.equal(brief().includes("## Connectors"), false);
  assert.equal(brief([]).includes("## Connectors"), false);
});

test("a ticket that waited names each blocker, its status and its pull requests, and one that waited on none has no such section", () => {
  const brief = (blockers?: { key: string; state: string; status: string; pulls: Record<string, "open" | "merged" | "closed"> }[]) =>
    briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers });
  const text = brief([{ key: "NBF-1944", state: "started", status: "In Review", pulls: { "https://github.com/o/libs/pull/8": "merged" } }, { key: "NBF-1", state: "completed", status: "Done", pulls: {} }]);
  assert.match(text, /- NBF-1944, In Review: https:\/\/github\.com\/o\/libs\/pull\/8 \(merged\)\n- NBF-1, Done: no pull request linked/);
  assert.match(text, /`gh release list --repo <owner>\/<repo>`/);
  assert.equal(brief().includes("## Tickets that blocked this one"), false);
  assert.equal(brief([]).includes("## Tickets that blocked this one"), false);
});

test("A11-497: a canceled or duplicate blocker is named apart, as one the ticket did not wait for, and never as one it waited until done", () => {
  const brief = (blockers: { key: string; state: string; status: string; pulls: Record<string, "open" | "merged" | "closed"> }[]) =>
    briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers });
  const mixed = brief([{ key: "NBF-1", state: "completed", status: "Done", pulls: {} }, { key: "NBF-2", state: "canceled", status: "Canceled", pulls: {} }, { key: "NBF-3", state: "duplicate", status: "Duplicate", pulls: {} }]);
  assert.match(mixed, /This ticket waited until each of these was done:\n\n- NBF-1, Done: no pull request linked\n/);
  assert.match(mixed, /This ticket did not wait for these, because they will never finish\. Do not rely on their work:\n\n- NBF-2, Canceled\n- NBF-3, Duplicate\n/);
  const onlyGone = brief([{ key: "NBF-2", state: "canceled", status: "Canceled", pulls: {} }]);
  assert.ok(onlyGone.includes("## Tickets that blocked this one"));
  assert.equal(onlyGone.includes("waited until each"), false, "nothing it waited for");
  assert.equal(onlyGone.includes("gh release list"), false, "and no release to check");
});

test("the machine's notes join the brief under their own heading, and a machine with none adds no heading", () => {
  const brief = (notes?: string) => briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open", notes });
  assert.ok(brief("Start apps with `npm run dev:atomic`.\n").includes("## On this machine\n\nStart apps with `npm run dev:atomic`.\n\n## The outcome file"));
  assert.equal(brief().includes("## On this machine"), false);
  assert.equal(brief("  \n").includes("## On this machine"), false, "an empty notes file adds nothing");
});

test("a machine's plugins are enabled in the worker's own settings, and none are named when it has none", () => {
  const base = { model: "sonnet", ticketDir: "/d", readDirs: [], hook: { node: "/n", bin: "/b" } };
  assert.deepEqual((workerSettings({ ...base, plugins: ["nbl-ui@applied-ai"] }) as any).enabledPlugins, { "nbl-ui@applied-ai": true });
  assert.equal("enabledPlugins" in workerSettings(base), false);
});

test("the brief asks for screenshots of a visible change, with the machine's own tools or a stated gap", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /when the change is visible, shows it/);
  assert.match(brief, /"Screenshot pending"/);
  assert.equal(brief.includes("no browser"), false, "a worker may have one: the machine says how in its notes");
});

test("the settings file holds the permission mode, the model, the repositories to read and both hooks, by absolute path", () => {
  const settings = workerSettings({ model: "sonnet", ticketDir: "/state/tickets/NBF-1270", readDirs: Object.values(clones), hook: { node: "/usr/bin/node", bin: "/tool/src/bin.ts" } }) as any;
  assert.equal(settings.autoMemoryEnabled, false);
  assert.equal(settings.model, "sonnet", "a resumed session, which loses its flags, keeps its model");
  assert.equal(settings.permissions.defaultMode, "bypassPermissions");
  assert.deepEqual(settings.permissions.additionalDirectories, ["/state/tickets/NBF-1270", "/work/nbl-ui-netbox", "/work/nbl-ui-platform-libs"]);
  assert.deepEqual(settings.hooks.Stop[0].hooks[0], { type: "command", command: "/usr/bin/node", args: ["/tool/src/bin.ts", "ticket:hook", "stop", "/state/tickets/NBF-1270"], timeout: 30 });
  assert.equal(settings.hooks.PreToolUse[0].matcher, "*");
  assert.deepEqual(settings.hooks.PreToolUse[0].hooks[0].args.slice(1, 3), ["ticket:hook", "pre-tool-use"]);
});

test("the flags end with --disallowedTools, so its list swallows no flag after it", () => {
  const flags = workerFlags({ name: "NBF-1270", model: "opus", effort: "high", addDirs: ["/a"] });
  assert.deepEqual(flags.slice(-2), ["--disallowedTools", "AskUserQuestion"]);
  assert.deepEqual(flags.slice(0, 6), ["--model", "opus", "--effort", "high", "--name", "NBF-1270"]);
  assert.equal(firstPrompt("/state/tickets/NBF-1270"), "Read /state/tickets/NBF-1270/brief.md and follow it.");
});

test("a run with a host file is given it in one --settings, before --disallowedTools; one without has none (HEY-258)", () => {
  const run = { name: "NBF-1270", model: "opus", effort: "high", addDirs: ["/a"] };
  const flags = workerFlags({ ...run, hostFile: "/home/agent/.atomaut/host.json" });
  assert.equal(flags.filter((flag) => flag === "--settings").length, 1);
  assert.deepEqual(JSON.parse(flags[flags.indexOf("--settings") + 1]), { env: { ATOMAUT_HOST: "/home/agent/.atomaut/host.json" } });
  assert.deepEqual(flags.slice(-2), ["--disallowedTools", "AskUserQuestion"]);
  assert.equal(workerFlags(run).includes("--settings"), false);
});

test("the brief tells the worker that a person may answer it after it hands the ticket back, and that it then writes a new outcome", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /A person may answer you here after a `needs-human` or `wrong-repo` outcome\. If one does, carry on with what they said, and write the outcome file again/);
});

test("a planning run is refused git's writes, a pull request and a worktree, and keeps git's reads", async () => {
  const { PLANNING_DENY } = await import("./worker-files.ts");
  const refused = (command: string) => PLANNING_DENY.some(({ pattern }) => new RegExp(pattern).test(command));
  for (const command of ["git commit -m x", "git -C /repos/a push origin b", "git --no-pager add .", "git -c core.x=y stash", "git checkout develop", "git rebase main",
    "gh pr create --draft", "gh pr edit 3", "node /tool/src/bin.ts ticket:worktree nbl-ui-netbox"]) assert.equal(refused(command), true, command);
  for (const command of ["git grep -n add", "git log --grep commit", "git show HEAD:src/a.ts", "git -C /repos/a fetch origin", "git diff origin/develop", "git branch -a", "gh pr view 12"]) {
    assert.equal(refused(command), false, command);
  }
});

test("both briefs tell a worker to stop for a person when a skill they name is missing, not to follow a copy of it", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { a: "/a" }, worktreeCommand: "wt", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  for (const brief of [work, plan, batch]) {
    assert.match(brief, /If a skill this brief names is not available in this session, write a `needs-human` outcome naming it, rather than following a copy of its files\./);
  }
});

test("A11-275: both planner briefs tell the planner to move a Before-merge line that needs a release, a person's machine or anything unreachable to After merge, and the worker's brief does not", () => {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { a: "/a" }, worktreeCommand: "wt", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assert.ok(brief.includes(MOVE_RULE), "the rule, whole");
    assert.match(brief, /needs a published release, a person's own machine, or anything else a worker cannot reach cannot be met before merge/);
    assert.match(brief, /`## Moved to After merge`, one bullet per line/);
  }
  assert.ok(!work.includes(MOVE_RULE), "a worker is briefed with the ticket the board already rewrote");
});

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

test("A11-272: the single planner's brief tells it to write a `## Blocked by` section with a `Blocked-by: <KEY>` line for each ticket a step needs; the batch planner's, which orders in order.json, and the worker's do not", () => {
  const { work, plan, batch } = rulesBriefs();
  assert.ok(plan.includes(BLOCKED_BY_RULE), "the rule, whole");
  assert.match(plan, /the plan has a section `## Blocked by`, placed before `## Paths`, with one line `Blocked-by: <KEY>` for each such ticket, the key alone on the line/);
  assert.match(plan, /a `Blocked-by:` line anywhere else in the plan is not read/);
  assert.ok(!batch.includes(BLOCKED_BY_RULE), "the board records a batch's order from order.json and reads no such section, so the batch planner is not told it will");
  assert.ok(!work.includes(BLOCKED_BY_RULE), "a worker is briefed with the plan the rule shaped");
});

test("A11-272: the worker's brief says a ticket wait ends its turn, that the board records the blocker and queues it behind, and that it never keeps its files while it waits", () => {
  const brief = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.match(brief, /A `ticket` wait ends your turn like the others: the board records that ticket as a blocker of yours, closes your run and queues the ticket behind it, and resumes your own session once that ticket is done, so you never hold the wait in your pane and never keep your files while you wait/);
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
  for (const [name, brief] of Object.entries({ work, plan, batch, review, publish, writer })) assert.ok(brief.includes(`## Commands that stall an unattended run\n\n${rule}`), `${name} carries the rule, with no host notes passed`);
});

test("A11-171: a batch's brief tells its planner that a person may answer in the terminal, and to swap an answered ticket's QUESTION.md for its plan files", () => {
  const brief = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  assert.ok(brief.includes("A person may answer you here after a `needs-human` outcome, and after a `planned` one that leaves a `QUESTION.md`: the board keeps this terminal open for them."));
  assert.ok(brief.includes("once a person answers a ticket's question, replace that ticket's `QUESTION.md` with its plan files, and write the outcome file again as the last thing you do."));
});

test("A11-77: a batch's brief teaches the wait field: stacking for code that builds on the blocker's diff, merged for work that needs its change live", () => {
  const brief = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  for (const part of ["\"wait\": \"merged\"", "A ticket waits until every ticket in its `after` has merged, in the same repository or another, and then starts on the default branch.",
    "GitHub will not auto-merge a pull request stacked on another's (HEY-184), so the board starts no stacked run, and `wait` no longer changes that.",
    "and its worker starts only once they are done, or, where it stacks on one, on that one's branch."]) {
    assert.ok(brief.includes(part), part);
  }
});

test("a single planning run's brief fills {keys} with its one ticket, so a batch planner's instruction plans a ticket alone as before", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "unattended: plan {keys} into {dir}" });
  assert.ok(plan.includes("unattended: plan NBF-1270 into /d/plan"));
});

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

test("a run stacked on its blockers is told to branch from one, link its pull request onto it, and say which, and they leave the waited-on list", () => {
  const draft = "https://github.com/o/nbl-ui-netbox/pull/12";
  const blockers: Blocker[] = [{ key: "NBF-1", state: "started", status: "In Review", branch: "nbf-1-fit", pulls: { [draft]: "open" as const } },
    { key: "NBF-5", state: "completed", status: "Done", pulls: {} }];
  const text = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "node bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers,
    stackedOn: [{ key: "NBF-1", url: draft, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head: null }] });
  for (const part of ["## Stack on the work you wait for", "Each has its branch pushed to `nbl-ui-netbox`", `- NBF-1: ${draft}, on branch \`nbf-1-fit\``,
    "`node bin.ts ticket:worktree nbl-ui-netbox --from <branch>`", "`gh pr view <its pull request url> --json headRefName`", "or on the last one listed when the plan does not say",
    "Run no `gh stack` command: the hook refuses them all.", "which branch, and which pull request if there is one, yours builds on"]) {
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
  assert.ok(text.includes("2. Open your pull request in place of the pull request step below: `gh pr create --draft`, with no `--base`."), "the step names no base, as a draft on a machine that keeps drafts (HEY-184)");
  const ready = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "node bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers,
    stackedOn: [{ key: "NBF-1", url: draft, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head: null }], drafts: false });
  assert.ok(ready.includes("below: `gh pr create`, ready, with no `--base`."), "and ready on one that does not");
  assert.equal(text.includes("draft pull request"), false, "no draft in the stack section");
  assert.ok(text.includes("6. Once the pull request yours is stacked on has merged, atomaut retargets yours to the default branch itself."), "the worker is told atomaut moves a stale base");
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
  assert.ok(text.includes("7. A stacked step needs no person to merge: once your pull request is approved, its required checks are green and the ones below it have merged, the arm bot merges it with GitHub's stack merge, up to yours and no further, and the board hands it back to the arm bot when needed."),
    "no person merges a stacked step, and the stack merge stops at the worker's own pull request");
  assert.ok(text.includes("Never unstack a stack, since another ticket builds on it: `gh stack unstack` is the person's, and the hook refuses it."), "a worker never unstacks");
  assert.ok(text.includes("3. Run no `gh stack` command: the hook refuses them all."), "item 3's rule stays, and now covers the link too");
  assert.equal(briefText({ ...options, stackedOn: undefined }).includes("A stacked step needs no person to merge"), false, "a worker with nothing stacked under it is told nothing of the stack merge");
});

test("A11-116: a stacked run whose blocker has no pull request yet is told its branch is pushed, branches from it, and never rebases it", () => {
  const head = "c".repeat(40);
  const blockers: Blocker[] = [{ key: "NBF-1", state: "started", status: "In Progress", branch: "nbf-1-fit", head, pulls: {} }];
  const text = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "node bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", blockers,
    stackedOn: [{ key: "NBF-1", url: null, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head }] });
  assert.ok(text.includes("- NBF-1: its branch `nbf-1-fit` is pushed in `nbl-ui-netbox`; there is no pull request yet"), "the base is named by its pushed branch");
  assert.ok(text.includes("`node bin.ts ticket:worktree nbl-ui-netbox --from <branch>`"), "the worktree is made from the branch");
  assert.ok(text.includes("`git ls-remote origin <branch>`"), "the branch is checked on the remote when there is no pull request");
  assert.ok(text.includes("`gh pr create --draft`, with no `--base`"), "the pull request is based on the default branch (HEY-184)");
  const named = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p", repo: "agent-org" });
  assert.ok(named.includes("The ticket's plan, project or an earlier run names `agent-org`, so its work lands there unless it belongs in another of these repositories"), "the repository the ticket is placed in is the default the worker is told");
  assert.equal(briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p" }).includes("an earlier run names"), false, "no repository, no line");
  assert.equal(text.includes("has an open pull request"), false, "it never says the base has an open pull request");
  assert.equal(text.includes("gh stack link"), false, "no link is asked for: the hook refuses it (HEY-184)");
  assert.ok(text.includes("Never rebase it, merge it in, or force-push"), "the worker never rebases the branch it builds on");
  assert.ok(text.includes("atomaut merges that branch into yours for you after you stop"), "atomaut does the merge");
  assert.ok(text.includes("that round merges the branch in by hand"), "a conflict is the worker's to merge by hand");
});

test("A11-306: a review round waits on its own processes in the foreground, each call under 10 minutes, and never ends its turn or a background task to wait; it waits on neither CI nor the review", () => {
  for (const brief of [review(), review("New review feedback on https://github.com/x/nbl-ui-netbox/pull/806, the newest from alice.")]) {
    assert.equal(brief.includes("--interval 30"), false, "no blocking command that returns when the checks finish");
    assert.match(brief, /Wait on a process you started yourself, such as a build or a test run, in the foreground, with a blocking command, and keep each Bash call under 10 minutes\./);
    assert.match(brief, /Never end your turn to wait for it, and never wait with `run_in_background` or a background task/);
    assert.match(brief, /The one background wait the brief allows is a Monitor on a process you started detached \(with `nohup`, `&`, `setsid` or a unit\)/, "a detached process is waited on by a Monitor, the one background wait the brief allows");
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

// A11-125: the planner writes its paths once, in `## Paths`, which both the overlap wait and `pr:open` read, so no Region section is asked for.
test("A11-125: both planner briefs ask for the ## Paths section alone, and name the repositories its prefix may be", () => {
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a", b: "/b" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a", b: "/b" }, run: "plan {keys} into {dir}" });
  for (const brief of [plan, batch]) {
    assert.equal(brief.includes("## Region"), false, "no Region section is asked for: the Paths section is the one");
    assert.ok(brief.includes("`<repo>` is one of the repository names above"), "each path is prefixed with one of the repositories named above");
  }
});

test("a drafts-on brief opens a draft: step 6 runs pr:open with --draft, names the ticket's keys, and its outcome example is draft-pr", () => {
  const brief = briefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", attachments: [], clones, worktreeCommand: "/node /tool/src/bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  assert.ok(brief.includes(`6. Push the branch and open ONE DRAFT pull request per repository you changed: write its body to a file, then run \`/node /tool/src/bin.ts pr:open create --draft --title "<type>(<scope>): <what changed>" --body-file <file>\`. The body links ${ticket.url}, and names the ticket \`Closes NBF-1270\` when this pull request completes it (its done-when is fully met), so the tracker closes the ticket when it merges.`), "A11-92: the closing keyword is asked for a completing pull request");
  assert.ok(brief.includes("`Outside-Region: <path> — <reason>`"), "a path outside the plan's Region is declared in the body");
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

test("both planning briefs say a ticket that is only a parent gets a plan saying so, which suggests queueing its children instead", () => {
  const single = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/r", planDir: "/r/plan", clones, run: "plan {keys} into {dir}" });
  for (const brief of [single, batch]) {
    assert.ok(brief.includes("A ticket that is only a parent, an epic whose work is all in the tickets under it, gets no plan for a run of its own."));
    assert.ok(brief.includes("names the child tickets that hold its work, and suggests the person queues those children instead of a run on it."));
  }
});

/*
 * A new-ticket run's brief (A11-94, A11-135): the instruction, the request quoted, the choices as requirements and where each lands, the team, the
 * read-only tracker and the two tools a run files with, and what the run writes last. Both modes run the create-ticket skill in full (A11-135).
 */

