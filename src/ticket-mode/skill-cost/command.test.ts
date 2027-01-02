import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { skillCostAnswer } from "./command.ts";
import type { ProjectSession, Usage } from "./command.types.ts";
import type { Report, Spend } from "./skill-cost.types.ts";
import { whole } from "./whole.ts";

const at = (second: number): string => new Date(Date.UTC(2027, 0, 1, 0, 0, second)).toISOString();
const line = (record: object): string => JSON.stringify(record);

/** A turn's record: the message `id`, written at `second`, with its usage: `input`, `output`, `read`, `written` and the `model`. */
const turn = (id: string, second: number, { input = 0, output = 0, read = 0, written = 0, model = "claude-opus-5-6" }: Usage) =>
  line({ type: "assistant", timestamp: at(second), message: { id, model, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: written }, content: [] } });

/** A call a script makes at `second` of the tool `name` with `input`, written as a record of its own with no usage. */
const call = (second: number, name: string, input: object) =>
  line({ type: "assistant", timestamp: at(second), message: { id: `virtual-${second}`, model: "<synthetic>", usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: "tool_use", id: `c${second}`, name, input }] } });

const skill = (second: number, name: string) => call(second, "Skill", { skill: `atomaut:${name}` });
const shell = (second: number, command: string) => call(second, "Bash", { command });
const edit = (second: number, file = "/h/tickets/worktrees/T-1/repo/a.ts") => call(second, "Edit", { file_path: file });
const skillText = (callId: string, characters: number) =>
  line({ type: "user", isMeta: true, sourceToolUseID: callId, message: { content: [{ type: "text", text: "x".repeat(characters) }] } });
const prompt = line({ type: "user", origin: { kind: "human" }, message: { content: "carry on" } });
const stop = (errors: string[]) => line({ type: "system", subtype: "stop_hook_summary", hookErrors: errors, hookInfos: [{ command: "node bin.ts ticket:hook stop /h/T-1", durationMs: 200 }] });

const queued = (commandMode: string, kind: string) => line({ type: "attachment", attachment: { type: "queued_command", commandMode, origin: { kind }, prompt: "go" } });

/** The instructions of a review in which the file at `filePath` is read. */
function instructionsAfter(filePath: string): number {
  const lines = [turn("m1", 1, { input: 100 }), skill(2, "clean-code-review"), fileRead(filePath), turn("m2", 3, { input: 200 })];
  const report = reportOf(projects({ "T-1": { lines } }));
  return skillRow(report, "clean-code-review").spend.parts.instructions;
}

/** A projects folder holding each of the `sessions` under its ticket's folder. */
function projects(sessions: Record<string, ProjectSession>): NodeJS.ProcessEnv {
  const home = temporaryDirectory("skill-cost");
  for (const [ticket, session] of Object.entries(sessions)) writeSession(join(home, "projects", `-h-tickets-worktrees-${ticket}`), session);
  return { CLAUDE_CONFIG_DIR: home };
}

/** One session's transcript in `folder`: its `lines`, its `helpers` beside it and when it was `modified`. */
function writeSession(folder: string, { lines, helpers = [], modified }: ProjectSession): void {
  mkdirSync(join(folder, "s1", "subagents"), { recursive: true });
  const file = join(folder, "s1.jsonl");
  writeFileSync(file, lines.join("\n"));
  if (modified !== undefined) utimesSync(file, modified, modified);
  for (const [number, helper] of helpers.entries()) writeFileSync(join(folder, "s1", "subagents", `agent-${number}.jsonl`), helper.join("\n"));
}

const reportOf = (environment: NodeJS.ProcessEnv, ...argv: string[]): Report => JSON.parse(skillCostAnswer(["--json", ...argv], environment)) as Report;

const skillRow = (report: Report, name: string) => {
  const row = report.skills.find((each) => each.name === name);
  assert.ok(row, `no row for ${name}`);
  return row;
};

const unitsOfParts = ({ parts }: Spend): number => Object.values(parts).reduce((sum, units) => sum + units, 0);

test("a message written on several lines is counted once, from its last line, and a <synthetic> one is no turn", () => {
  const environment = projects({ "T-1": { lines: [skill(0, "create-ticket"), turn("m1", 1, { input: 5, output: 1 }), turn("m1", 2, { input: 5, output: 9 }), shell(3, "ls")] } });
  const [row] = reportOf(environment).tickets;
  assert.equal(row?.spend.tokens.output, 9);
  assert.equal(unitsOfParts(row.spend), 5 + 9 * 5);
  assert.equal(reportOf(environment).tickets.length, 1);
});

test("a span starts with the turn that called the skill, divides carried conversation from instructions and code, and ends at a push", () => {
  const environment = projects({ "T-1": { lines: [
    turn("m0", 0, { written: 100 }),
    turn("m1", 1, { read: 100, written: 20 }),
    skill(2, "clean-code-review"),
    skillText("c2", 40),
    turn("m2", 3, { read: 120, written: 40, output: 2 }),
    shell(4, "git push origin HEAD"),
    turn("m3", 5, { read: 1000 }),
  ] } });
  const { spend, calls } = skillRow(reportOf(environment), "clean-code-review");
  assert.equal(calls, 1);
  assert.deepEqual(spend.tokens, { input: 0, output: 2, cacheRead: 220, cacheWrite5m: 0, cacheWrite1h: 60 });
  assert.deepEqual(spend.parts, { carried: 10 + 25 + 12, instructions: 12.5, code: 37.5, output: 10, helpers: 0 });
});

test("a new prompt ends a span, and a skill called inside create-ticket does not, and has a row for its own text", () => {
  const environment = projects({ "T-1": { lines: [
    turn("m1", 1, { input: 1 }),
    skill(2, "create-ticket"),
    turn("m2", 3, { input: 10 }),
    skill(4, "grilling"),
    skillText("c4", 80),
    turn("m3", 5, { input: 100 }),
    prompt,
    turn("m4", 6, { input: 1000 }),
  ] } });
  const report = reportOf(environment);
  assert.equal(skillRow(report, "create-ticket").spend.tokens.input, 111);
  const grilling = skillRow(report, "grilling");
  assert.equal(grilling.isNested, true);
  assert.equal(unitsOfParts(grilling.spend), 20 * 1.25);
  assert.equal(report.totalUnits, 1111);
});

test("a helper's tokens belong to the span it started in, by its own model, and an unreadable one is named", () => {
  const environment = projects({ "T-1": {
    lines: [turn("m1", 1, { input: 1 }), skill(2, "clean-code-review"), turn("m2", 9, { input: 1 })],
    helpers: [[turn("h1", 5, { input: 40, output: 2, model: "claude-sonnet-5-6" })], ["{cut", "{cut"]],
  } });
  const report = reportOf(environment);
  const helped = report.skills.find((row) => row.model === "claude-sonnet-5-6");
  assert.equal(helped?.spend.parts.helpers, 50);
  assert.equal(report.totalUnits, 52);
  assert.match(report.unread.join(","), /^T-1 s1: 2 of the 2 lines .*agent-1\.jsonl are not JSON/);
});

test("an unreadable session is named and counts nothing", () => {
  const report = reportOf(projects({ "T-1": { lines: ["{cut", "{cut"] } }));
  assert.equal(report.sessions, 0);
  assert.match(report.unread.join(","), /^T-1 s1: 2 of the 2 lines of /);
});

const REVIEWED_FOUR_TIMES = [
  turn("m1", 1, { input: 1 }), skill(2, "clean-code-review"), turn("m2", 3, { input: 2 }),
  edit(4, "/h/tickets/T-1/outcome.json"), turn("m3", 5, { input: 4 }),
  turn("m4", 6, { input: 8 }), skill(7, "clean-code-review"),
  turn("m5", 8, { input: 16 }), edit(9), turn("m6", 10, { input: 32 }),
  turn("m7", 11, { input: 64 }), skill(12, "clean-code-review"),
  shell(13, "sed -i s/a/b/ a.ts"), turn("m8", 14, { input: 128 }),
  turn("m9", 15, { input: 256 }), skill(16, "clean-code-review"),
];

test("later reviews are told apart by what came before them, and the turns after a review's first edit are its fixing", () => {
  const report = reportOf(projects({ "T-1": { lines: REVIEWED_FOUR_TIMES } }));
  const { none, change, shell: mayHave } = report.laterReviews;
  assert.deepEqual([none.count, change.count, mayHave.count], [1, 1, 1]);
  assert.equal(none.units, 8 + 16 + 32);
  assert.equal(report.causes.find(({ name }) => name === "fixing and checking inside reviews")?.units, 32);
  assert.deepEqual(report.causes.map(({ units }) => units), report.causes.map(({ units }) => units).toSorted((a, b) => b - a));
});

test("a Stop firing that says nothing is told from one that sends the run back, with the tokens its next turn gained", () => {
  const { stops } = reportOf(projects({ "T-1": { lines: [
    turn("m1", 1, { input: 100, output: 10 }), stop(["wait"]), turn("m2", 2, { input: 150 }),
    stop([]), prompt, turn("m3", 3, { input: 900 }), stop([]),
  ] } }));
  assert.deepEqual([stops.firings, stops.silent, stops.sentBack], [3, 2, 1]);
  assert.deepEqual(stops.addedSentBack, { count: 1, median: 40 });
  const carryOnTokens = 2;
  assert.deepEqual(stops.addedSilent, { count: 1, median: 900 - 150 - carryOnTokens });
  assert.deepEqual(stops.hooks, [{ name: "ticket:hook stop", firings: 3, medianMs: 200, p95Ms: 200 }]);
});

test("the newest sessions of the named tickets since a date are read", () => {
  const lines = [turn("m1", 1, { input: 1 })];
  const environment = projects({ "T-1": { lines, modified: 1000 }, "T-2": { lines, modified: 2000 }, "T-3": { lines, modified: 3000 } });
  const read = (...argv: string[]) => reportOf(environment, ...argv).tickets.map(({ name }) => name).toSorted((a, b) => a.localeCompare(b));
  assert.deepEqual(read("--sessions", "2"), ["T-2", "T-3"]);
  assert.deepEqual(read("--ticket", "T-1", "--ticket", "T-2"), ["T-1", "T-2"]);
  assert.deepEqual(read("--since", "1970-01-01T00:40:00Z"), ["T-3"]);
});

test("the text names each table, and an argument the command does not take is refused", () => {
  const environment = projects({ "T-1": { lines: REVIEWED_FOUR_TIMES } });
  const text = skillCostAnswer([], environment);
  for (const heading of ["Per skill", "Per ticket", "Causes, largest first", "Later reviews", "Stop hooks"]) assert.ok(text.includes(`## ${heading}`), heading);
  assert.ok(text.includes("| clean-code-review | claude-opus-5-6 | 1 | 4 |"), text);
  assert.throws(() => skillCostAnswer(["--session", "2"], environment), /unknown argument --session/);
  assert.throws(() => skillCostAnswer(["--sessions", "0"], environment), /whole number/);
  assert.throws(() => skillCostAnswer(["--ticket"], environment), /needs a value/);
  assert.throws(() => skillCostAnswer(["--since", "soon"], environment), /needs a date/);
});

test("a helper started after a push is in no skill's row, and one started before it is", () => {
  const report = reportOf(projects({ "T-1": {
    lines: [turn("m1", 1, { input: 1 }), skill(2, "clean-code-review"), shell(10, "git push"), turn("m2", 20, { input: 1 })],
    helpers: [[turn("h1", 5, { input: 40 })], [turn("h2", 15, { input: 400 })]],
  } }));
  assert.equal(skillRow(report, "clean-code-review").spend.parts.helpers, 40);
  assert.equal(report.totalUnits, 442);
});

test("instructions take no more of a turn than what it added to the carried conversation", () => {
  const report = reportOf(projects({ "T-1": { lines: [turn("m1", 1, { input: 100 }), skill(2, "create-ticket"), skillText("c2", 4000), turn("m2", 3, { input: 110 })] } }));
  const { parts } = skillRow(report, "create-ticket").spend;
  assert.deepEqual([parts.carried, parts.instructions, parts.code], [200, 10, 0]);
});

test("a skill named by `name` is read, and a shell command after an edit leaves the review's cause an edit", () => {
  const report = reportOf(projects({ "T-1": { lines: [
    turn("m1", 1, { input: 1 }), skill(2, "clean-code-review"), edit(3), shell(4, "rm a.ts"),
    turn("m2", 5, { input: 1 }), call(6, "Skill", { name: "/atomaut:clean-code-review" }),
  ] } }));
  assert.equal(skillRow(report, "clean-code-review").calls, 2);
  assert.deepEqual([report.laterReviews.change.count, report.laterReviews.shell.count], [1, 0]);
  assert.match(report.causes.find(({ name }) => name.startsWith("later reviews"))?.note ?? "", /^1 calls/);
  assert.deepEqual(report.causes.filter(({ name }) => name.includes("the clean-code-review skill")), []);
});

test("a background notice's tokens are not counted as the Stop hook's", () => {
  const notice = line({ type: "user", message: { content: "x".repeat(40) } });
  const { stops } = reportOf(projects({ "T-1": { lines: [turn("m1", 1, { input: 100 }), stop([]), notice, turn("m2", 2, { input: 150 })] } }));
  assert.deepEqual(stops.addedSilent, { count: 1, median: 40 });
});

test("only ticket folders are read, and the text and JSON name what could not be read, by its file", () => {
  const environment = projects({ "T-1": { lines: ["{cut", "{cut"] } });
  writeSession(join(environment.CLAUDE_CONFIG_DIR ?? "", "projects", "-h-tickets-worktrees-writer"), { lines: [turn("m1", 1, { input: 1 })] });
  const json = skillCostAnswer(["--json"], environment);
  assert.ok(json.startsWith("{\n  \"sessions\": 0,"), json.slice(0, 40));
  assert.match((JSON.parse(json) as Report).unread.join(","), /s1\.jsonl are not JSON$/);
  assert.ok(skillCostAnswer([], environment).includes("## Not read (not counted as 0)"));
  const whole = { "T-1": { lines: [turn("m1", 1, { input: 1 })] } };
  assert.ok(!skillCostAnswer([], projects(whole)).includes("## Not read"));
});

test("a prompt queued while the run was busy ends a span, and a queued notice does not", () => {
  const report = reportOf(projects({ "T-1": { lines: [
    turn("m1", 1, { input: 1 }), skill(2, "clean-code-review"), queued("task-notification", "task-notification"),
    turn("m2", 3, { input: 10 }), queued("prompt", "human"), turn("m3", 4, { input: 100 }),
  ] } }));
  assert.equal(skillRow(report, "clean-code-review").spend.tokens.input, 11);
});

test("after a compaction a span carries what its first turn since then held", () => {
  const report = reportOf(projects({ "T-1": { lines: [
    turn("m1", 1, { input: 1000 }), skill(2, "create-ticket"), line({ type: "system", subtype: "compact_boundary" }),
    turn("m2", 3, { input: 100 }), turn("m3", 4, { input: 130 }),
  ] } }));
  const { parts } = skillRow(report, "create-ticket").spend;
  assert.deepEqual([parts.carried, parts.code], [1000 + 100 + 100, 30]);
});

test("a later call counts the skill text an earlier one left in the conversation as instructions", () => {
  const report = reportOf(projects({ "T-1": { lines: [
    turn("m1", 1, { input: 100 }), skill(2, "clean-code-review"), skillText("c2", 40), shell(3, "git push"),
    turn("m2", 4, { input: 100 }), skill(5, "clean-code-review"),
  ] } }));
  const { parts } = skillRow(report, "clean-code-review").spend;
  assert.deepEqual([parts.instructions, parts.carried], [10, 190]);
});

test("a redirect to a file outside the checkout is not a command that may have edited", () => {
  const report = reportOf(projects({ "T-1": { lines: [
    turn("m1", 1, { input: 1 }), skill(2, "clean-code-review"), shell(3, "npm run x > /home/a/.cache/x.log"), shell(4, "echo ok > /home/a/tickets/T-1/outcome.json"),
    turn("m2", 5, { input: 1 }), skill(6, "clean-code-review"), shell(7, "echo x > src/a.ts"), turn("m3", 8, { input: 1 }), skill(9, "clean-code-review"),
  ] } }));
  assert.deepEqual([report.laterReviews.none.count, report.laterReviews.shell.count], [1, 1]);
});

const fileRead = (filePath: string) => line({ type: "user", message: { content: [{ type: "tool_result" }] }, toolUseResult: { file: { filePath, content: "x".repeat(40) } } });

test("a skill's reference file that is read is instructions, and any other file read is not", () => {
  assert.equal(instructionsAfter("/p/skills/clean-code-review/references/testing.md"), 10);
  assert.equal(instructionsAfter("/h/repo/src/a.ts"), 0);
});

test("a turn read wholly from the cache is counted, a call written twice is one call, and a cause that cost nothing is left out", () => {
  const report = reportOf(projects({ "T-1": { lines: [turn("m1", 1, { input: 100 }), skill(2, "clean-code-review"), skill(2, "clean-code-review"), turn("m2", 3, { read: 100 })] } }));
  const row = skillRow(report, "clean-code-review");
  assert.equal(row.calls, 1);
  assert.equal(unitsOfParts(row.spend), 110);
  assert.deepEqual(report.causes.map(({ name, units }) => [name, units]), [["first reviews", 110]]);
});

test("a figure that rounds to nothing from below is printed as 0", () => {
  const rounding = -0.2;
  assert.equal(whole(rounding), "0");
});

test("HEY-678: the printed table names each skill's row, and says which was called inside create-ticket", () => {
  const lines = [turn("m1", 1, { input: 100 }), skill(2, "create-ticket"), turn("m2", 3, { input: 100 }), skill(4, "grilling"), turn("m3", 5, { input: 100 })];
  const text = skillCostAnswer([], projects({ "T-1": { lines } }));
  assert.match(text, /^\| create-ticket \| claude-opus-5-6 \|/m);
  assert.match(text, /^\| grilling \(inside create-ticket\) \| claude-opus-5-6 \|/m);
});
