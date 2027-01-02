/**
 * The planner's one automatic retry when its plan misses a blocker pull request: what is checked, when it is not, and what a worker may not write.
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stopVerdict, toolVerdict } from "../hook.ts";
import { lineForm } from "../plan-claims/blocker-findings-check.ts";
import { isOutcomeWritten } from "../pool-settle/pool-outcome.ts";
import { FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, LEFTOVERS_FILE, QUESTION_FILE } from "../worker-files/worker-files.ts";
import type { GivenRow, MissingMark, RetriedMark } from "./planning-retry.types.ts";
import { bash } from "./tool-call-fixture.ts";

const PULL_A = "https://github.com/a11ign/agent-org/pull/1841";
const PULL_B = "https://github.com/a11ign/agent-org/pull/1843";
const PLAN_WITH = (...urls: string[]): string => `# Plan\n\n${urls.length === 0 ? "" : `## What the blockers found\n\n${urls.map((url) => `- ${url}: it applies here.`).join("\n")}\n\n`}## Paths\n\n- \`atomaut:src/a.ts\`\n`;

/**
 * A planning run's ticket directory: its outcome, the list its brief gave, and each ticket's plan folder holding `plans[key]` (file name to text).
 * @param outcome the outcome the planner wrote, as an object
 * @param given the tickets the brief gave, each with the pull requests its blockers name
 * @param plans each ticket's plan files, by ticket key and then by file name
 */
function planningRun(outcome: object, given: readonly GivenRow[], plans: Record<string, Record<string, string>>) {
  const directory = temporaryDirectory("ticket-hook-findings-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify(outcome));
  const rows = given.map(({ key, urls, siblings }) => ({ key, planDir: join(directory, "plan", key), urls, ...(siblings !== undefined && { siblings }) }));
  writeFileSync(join(directory, FINDINGS_GIVEN_FILE), JSON.stringify(rows));
  for (const { key, planDir } of rows) writePlanFolder(planDir, plans[key] ?? {});
  return { directory, planDirectory: (key: string) => join(directory, "plan", key) };
}

/**
 * Writes a plan folder with its files.
 * @param planDirectory the plan folder to write
 * @param files the plan files to write in it, by name, with their text
 */
function writePlanFolder(planDirectory: string, files: Record<string, string>): void {
  mkdirSync(planDirectory, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(planDirectory, name), text);
}

const PLANNED = { kind: "planned" };

/**
 * The planner writing its outcome again after a retry, as the refusal tells it to: a file newer than the stale mark the retry left.
 * @param directory the ticket directory whose outcome is written again
 */
function writeOutcomeAgain(directory: string): void {
  const later = Date.now() / 1000 + 5;
  writeFileSync(join(directory, "outcome.json"), JSON.stringify(PLANNED));
  utimesSync(join(directory, "outcome.json"), later, later);
}

test("A11-207: a planned stop whose plan misses a blocker pull request is refused once, naming it and the line form, and the next stop is allowed whatever the plan says", () => {
  const { directory, planDirectory } = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A, PULL_B] }], { "A11-191": { "plan.md": PLAN_WITH(PULL_B) } });
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2);
  const said = refused.say.join("\n");
  for (const part of [PULL_A, "A11-191", planDirectory("A11-191"), lineForm([PULL_A]), "the one automatic retry", `write ${join(directory, "outcome.json")} again as the last thing you do`]) {
    assert.ok(said.includes(part), `the refusal says ${part}`);
  }
  assert.equal(said.includes(`- ${PULL_B}: <`), false, "it asks only for what is missing");
  const mark = JSON.parse(readFileSync(join(directory, FINDINGS_RETRIED_FILE), "utf8")) as RetriedMark;
  assert.deepEqual(mark.missing, { "A11-191": [PULL_A] });
  assert.equal(typeof mark.at, "number");
  assert.equal(existsSync(join(directory, "stop-refusals")), false, "the retry does not use the outcome refusal count");
  assert.equal(isOutcomeWritten(directory), false, "the refused outcome is stale, so the board does not settle the plan while the planner fixes it");
  writeFileSync(join(planDirectory("A11-191"), "plan.md"), PLAN_WITH(PULL_A, PULL_B));
  writeOutcomeAgain(directory);
  assert.equal(isOutcomeWritten(directory), true, "the outcome the planner writes again is the board's to read");
  assert.equal(stopVerdict(directory).code, 0, "a plan that now names both is allowed");
});

test("A11-207: a second miss is allowed through, for the board's check to send to a person, and the mark is the only thing that bounds the retry", () => {
  const { directory } = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  assert.equal(stopVerdict(directory).code, 2, "the first miss is asked for");
  writeOutcomeAgain(directory);
  assert.deepEqual(Array.from({ length: 3 }, () => stopVerdict(directory).code), [0, 0, 0], "the plan still misses it and every later stop is allowed");
});

test("A11-207: a plan that names every pull request, or a brief that listed none, is never retried, and a blocker with no pull request needs no line", () => {
  const named = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH(PULL_A) } });
  assert.equal(stopVerdict(named.directory).code, 0);
  assert.equal(existsSync(join(named.directory, FINDINGS_RETRIED_FILE)), false, "no mark when nothing was missing");
  const none = planningRun(PLANNED, [{ key: "A11-191", urls: [] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  assert.equal(stopVerdict(none.directory).code, 0, "a ticket whose blockers have no pull request on the list: a plan with no section passes");
  assert.equal(existsSync(join(none.directory, FINDINGS_RETRIED_FILE)), false);
});

test("A11-207: only a planned outcome with a list is retried: a needs-human outcome, a run with no list and a plan folder with a question or no plan are not", () => {
  const asked = planningRun({ kind: "needs-human", reason: "which?", escalation: "reserved" }, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  assert.equal(stopVerdict(asked.directory).code, 0, "a needs-human outcome");
  const unlisted = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  rmSync(join(unlisted.directory, FINDINGS_GIVEN_FILE));
  assert.equal(stopVerdict(unlisted.directory).code, 0, "a run with no findings-given list (a worker's run, or a board older than this)");
  const question = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { [QUESTION_FILE]: "**Escalation:** reserved\n\nwhich?" } });
  assert.equal(stopVerdict(question.directory).code, 0, "a ticket that wrote a question");
  const empty = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], {});
  assert.equal(stopVerdict(empty.directory).code, 0, "a plan folder with no plan is the board's refusal, not a findings one");
  assert.equal(existsSync(join(empty.directory, FINDINGS_RETRIED_FILE)), false);
});

test("A11-207: the plan is read as the board reads it: any plain markdown file of the folder counts, and a file that is not markdown does not", () => {
  const split = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "a.md": PLAN_WITH(), "b.md": `## What the blockers found\n\n- ${PULL_A}: yes.\n` } });
  assert.equal(stopVerdict(split.directory).code, 0, "the section may be in any one file");
  const text = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "a.md": PLAN_WITH(), "notes.txt": PLAN_WITH(PULL_A) } });
  assert.equal(stopVerdict(text.directory).code, 2, "a .txt file is not a plan file");
});

test("A11-207: a batch is checked ticket by ticket, and the retry names only the tickets that missed", () => {
  const { directory } = planningRun(PLANNED, [{ key: "A11-1", urls: [PULL_A] }, { key: "A11-2", urls: [PULL_B] }, { key: "A11-3", urls: [] }],
    { "A11-1": { "plan.md": PLAN_WITH(PULL_A) }, "A11-2": { "plan.md": PLAN_WITH() }, "A11-3": { "plan.md": PLAN_WITH() } });
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2);
  assert.ok(refused.say.join("\n").includes("A11-2") && !refused.say.join("\n").includes("A11-1 "), "only A11-2 is named");
  const retried = JSON.parse(readFileSync(join(directory, FINDINGS_RETRIED_FILE), "utf8")) as MissingMark;
  assert.deepEqual(retried.missing, { "A11-2": [PULL_B] });
});

test("A11-207: a list or a plan the hook cannot read lets the stop through out loud, and the board's check decides", () => {
  const garbled = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  writeFileSync(join(garbled.directory, FINDINGS_GIVEN_FILE), "{not json");
  const lenient = stopVerdict(garbled.directory);
  assert.equal(lenient.code, 0);
  assert.match(lenient.say.join("\n"), /is not a list of tickets, so the plan was not checked and the stop is ALLOWED/);
  const unreadable = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  const failing = stopVerdict(unreadable.directory, { read: (path) => { if (path.endsWith("plan.md")) throw new Error("EIO"); return readFileSync(path, "utf8"); } });
  assert.equal(failing.code, 0);
  assert.match(failing.say.join("\n"), /could not check the plan against .*findings-given\.json \(EIO\), so the stop is ALLOWED/);
  assert.equal(existsSync(join(unreadable.directory, FINDINGS_RETRIED_FILE)), false, "no retry was spent on a plan the hook could not read");
});

test("A11-207: the retry does not reset or use the outcome refusal count, so an outcome fix and the findings retry each keep their own", () => {
  const { directory, planDirectory } = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  writeFileSync(join(directory, "stop-refusals"), "1");
  assert.equal(stopVerdict(directory).code, 2, "the findings retry");
  assert.equal(readFileSync(join(directory, "stop-refusals"), "utf8"), "1", "the count stays where the outcome problem left it");
  writeFileSync(join(planDirectory("A11-191"), "plan.md"), PLAN_WITH(PULL_A));
  writeOutcomeAgain(directory);
  assert.equal(stopVerdict(directory).code, 0);
  assert.equal(readFileSync(join(directory, "stop-refusals"), "utf8"), "0", "an outcome that passes resets it, as before");
});

function assertListFileWriteRefused(name: string): void {
  assert.equal(bash(`echo '[]' > /state/tickets/A11-1/${name}`), 2, name);
  assert.equal(bash(`rm /state/tickets/A11-1/${name}`), 2, `rm ${name}`);
  assert.equal(toolVerdict("Write", { file_path: `/state/tickets/A11-1/${name}`, content: "[]" }).code, 2, `Write ${name}`);
  assert.equal(toolVerdict("Edit", { file_path: `/state/tickets/A11-1/${name}` }).code, 2, `Edit ${name}`);
}

test("A11-207: no worker may write the list its plan is checked against or the mark of its retry, by a command or a file tool", () => {
  for (const name of [FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, LEFTOVERS_FILE]) {
    assertListFileWriteRefused(name);
  }
});

test("HEY-656: a plan that misses both a blocker and the siblings' leftovers is asked once for both", () => {
  const { directory, planDirectory } = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A], siblings: ["18627 links 51"] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2);
  const said = refused.say.join("\n");
  for (const part of [PULL_A, "## What the siblings left", "None is related: <reason>", "the one automatic retry"]) assert.ok(said.includes(part), `the refusal says ${part}`);
  writeFileSync(join(planDirectory("A11-191"), "plan.md"), PLAN_WITH(PULL_A).replace("## Paths", "## What the siblings left\n\nNone is related: fonts.\n\n## Paths"));
  writeOutcomeAgain(directory);
  assert.equal(stopVerdict(directory).code, 0);
});

test("HEY-656: siblings' leftovers are asked for in a plan whose blockers have no pull request, and a plan that names one is allowed", () => {
  const missed = planningRun(PLANNED, [{ key: "A11-191", urls: [], siblings: ["18627 links 51"] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  const refused = stopVerdict(missed.directory);
  assert.equal(refused.code, 2);
  assert.doesNotMatch(refused.say.join("\n"), /blocker pull request:/);
  const named = planningRun(PLANNED, [{ key: "A11-191", urls: [], siblings: ["18627 links 51"] }], { "A11-191": { "plan.md": `${PLAN_WITH()}\n## What the siblings left\n\n18627 links 51 has this cause.\n` } });
  assert.equal(stopVerdict(named.directory).code, 0);
});
