/** The README's example instruction is the one a host file starts from, so it is held to the same rule as the built-in one. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { FAKE_TRACKER_WRITING } from "../../plugins/fakes/tracker.ts";
import { connectorsText } from "../brief-text/brief-common.ts";
import type { WriterForm } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketWriterMode } from "../queue/writer-modes.types.ts";
import { ticket } from "./brief-fixture.ts";
import { workerSettings, writerBriefText, writerPrompt } from "./worker-files.ts";

const WRITER = { run: "Run the a11ign:create-ticket skill for this request: {request}.", clones: { "nbl-ui-netbox": "/r/netbox" } };

/**
 * The brief a run of `mode` is given, for the request "x" with nothing else chosen.
 * @param mode quick or grill, the mode the board gives the run
 */
const briefIn = (mode: TicketWriterMode) => writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "x", mode, placement: "auto", form: {}, dir: "/d", pickTeam: "A11" });

/**
 * Each pattern is in the text: a brief is checked as one list of what it must say.
 * @param text the brief to check
 * @param patterns the patterns the text must each match
 */
const assertSaysEach = (text: string, patterns: readonly RegExp[]): void => {
  for (const pattern of patterns) assert.match(text, pattern);
};

test("A11-135: the brief tells a run to run the create-ticket skill in full, in both modes, and forbids no step of it", () => {
  const readme = "Run the a11ign:create-ticket skill, {mode}, for this request: {request}. Make the ticket and attach its plan.";
  for (const mode of ["quick", "grill"] as const) {
    for (const run of [WRITER.run, readme]) {
      assertRunsSkillInFull(mode, run);
    }
  }
});

function assertRunsSkillInFull(mode: TicketWriterMode, run: string): void {
  const brief = writerBriefText({ writing: FAKE_TRACKER_WRITING, run, request: "x", mode, placement: "auto", form: {}, clones: {}, dir: "/d", pickTeam: "A11" });
  assertSaysEach(brief, [/Run the `a11ign:create-ticket` skill in full/, /call the tracker's create-or-update tool with an `id`/]);
  for (const banned of [/drafts only/i, /\bskip/i, /do not run the grill/i, /no plan/i, /create no ticket/i]) {
    assert.doesNotMatch(brief, banned, `${mode}: no instruction to skip a step (${banned})`);
  }
}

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

/** The brief of a request placed `placement`, with the choices `form` names, for the request "x". */
const placedBrief = (placement: "auto" | "manual", form: WriterForm) =>
  writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "x", mode: "quick", placement, form, dir: "/d", pickTeam: "A11" });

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

/** The brief of a request filed with the run's `team` on a machine whose Pick view lists `pickTeam`, for the request "x". */
const teamBrief = (team: string | undefined, pickTeam: string | null) =>
  writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "x", mode: "quick", placement: "auto", form: {}, dir: "/d", team, pickTeam });
/**
 * The Team bullet of a brief: the line `- **Team:**` and the four numbered steps under it.
 * @param brief the brief text the writer builds
 */
const teamRuleOf = (brief: string): string => present(/- \*\*Team:\*\*[^\n]*\n(?: {2}\d\. [^\n]*\n?)+/.exec(brief), "the team rule of the brief")[0];

const STEP_1_NONE = /1\. \*\*The request's own team:\*\* the request sets no team of its own, so the team of the parent ticket the form names, if it names one\. A parent you choose yourself under Auto placement takes its team in the same way\./;
const ONLY_TEAM_STEP = /3\. \*\*The workspace's only team:\*\* list the teams with the read-only Fake tools, leave out each team that is retired or archived, and use the one team left when exactly one is\./;
const NO_TEAM_STEP = /4\. \*\*Otherwise\*\* end needs-human, since no team is known\. Never choose among several teams\./;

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
  const configured = teamRuleOf(teamBrief(undefined, "A11"));
  assertSaysEach(configured, [STEP_1_NONE, /2\. \*\*The configured tracker team:\*\* `A11`, the team the Pick view lists\./, ONLY_TEAM_STEP, NO_TEAM_STEP]);
  const neither = teamRuleOf(teamBrief(undefined, null));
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
  assert.match(teamRuleOf(briefIn("quick")), STEP_1_NONE);
});

test("A11-135: the brief keeps the duplicate check under Possible duplicates, and reads the tracker with read-only tools", () => {
  assertSaysEach(briefIn("quick"), [
    /read-only Fake tools, for an open ticket/,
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
    assertNamesMode(mode);
  }
});

function assertNamesMode(mode: TicketWriterMode): void {
  const brief = briefIn(mode);
  assert.match(brief, /^## The mode$/m);
  assert.match(brief, new RegExp(`whatever the instruction under "What to do" says: \`${mode}\`.`));
}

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

const RENAMED = { mcp__fake__CreateTicket: { as: "mcp__fake__create_ticket" }, mcp__fake__Upload: { as: "mcp__fake__prepare_upload" }, mcp__fake__Read: { as: "mcp__fake__get_ticket" }, mcp__fake__Comment: { as: "mcp__fake__save_comment", only: { "target.type": ["Issue"] } } };

test("HEY-285: a creation under a new name is recorded too", () => {
  const settings = workerSettings({ model: "sonnet", ticketDir: "/d", readDirs: [], hook: { node: "node", bin: "bin" }, writer: FAKE_TRACKER_WRITING, renamed: RENAMED }) as any;
  assert.equal(settings.hooks.PostToolUse[0].matcher, "mcp__fake__create_ticket|mcp__fake__CreateTicket");
});

test("HEY-285: a new-ticket brief names both forms of each tool it grants, and that the new ones take UUIDs", () => {
  const request = { run: "{request}", request: "x", mode: "quick" as const, placement: "auto" as const, form: {}, clones: {}, dir: "/d", pickTeam: "A11", writing: FAKE_TRACKER_WRITING };
  const text = writerBriefText({ ...request, renamed: RENAMED });
  assert.match(text, /create the ticket with `mcp__fake__create_ticket` or `mcp__fake__CreateTicket`, with no `id`/);
  assert.match(text, /`mcp__fake__prepare_upload` or `mcp__fake__Upload` and `mcp__fake__attach_upload`/);
  assert.match(text, /take UUIDs for `project`, `parent` and `issue`/);
  assert.match(text, /`relationships` with `isBlockedBy` and `isRelatedTo` only/);
  assert.doesNotMatch(text, /`get`, `list`, `search`, `extract`/);
  assert.doesNotMatch(writerBriefText({ ...request, renamed: {} }), /UUID/);
});

test("HEY-285: the connectors section names the new tools the machine's patterns let through, and no filing tool", () => {
  const text = connectorsText(["^mcp__fake__(get|list)_", "^mcp__fake__save_comment$"], RENAMED);
  assert.match(text, /new names are let through too: `mcp__fake__Read`, `mcp__fake__Comment` \(only with `target\.type` Issue\)\./);
  assert.match(connectorsText(["^mcp__linear__(get|list)_", "^mcp__linear__save_issue$"]), /`mcp__linear__RetrieveEntities`/);
  assert.doesNotMatch(connectorsText(["^mcp__linear__"]), /CreateIssue|PrepareFileUpload/);
  assert.doesNotMatch(connectorsText(["^mcp__slack__"], RENAMED), /renamed/);
});

test("a request reaches the writer's instruction as the person wrote it, with its dollar signs and its braces", () => {
  const request = "Charge $$5, keep $& and $', and explain {dir}";
  for (const boardFiles of [false, true]) {
    const brief = writerBriefText({ writing: FAKE_TRACKER_WRITING, run: "In {dir}, write {request} ({mode})", request, mode: "quick", placement: "auto", form: {}, clones: {}, dir: "/d", pickTeam: "A11", boardFiles });
    assert.ok(brief.includes(`In /d, write ${request} (quick)`), `boardFiles ${boardFiles}`);
  }
});

test("HEY-555: both writer briefs show the nothing-to-file outcome and say when to use it", () => {
  for (const boardFiles of [true, false]) {
    const brief = writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "x", mode: "quick", placement: "auto", form: {}, dir: "/d", pickTeam: "A11", boardFiles });
    assertSaysEach(brief, [/\{ "kind": "nothing-to-file", "reason": "<why there is no ticket to write, with the evidence>", "tickets": \["A11-12"\] \}/, /the defect is already fixed on the default branch, or one existing ticket already asks for all of it/]);
  }
});
