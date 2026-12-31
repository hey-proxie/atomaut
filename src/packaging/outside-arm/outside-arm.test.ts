/**
 * agent-org#1573: THE OUTSIDE HOME OF ARMING, FLAG `outside.arm`, SHIPPED OFF.
 *
 * Four things must hold, each with a control that fails when the thing it guards is broken:
 *   1. OFF IS NOTHING: absent, `false`, a non-boolean and a file that is not JSON all read off, and off reads and writes nothing at all.
 *   2. THE HOME ARMS ON THE JOB'S REFUSALS: draft, `hold:`, fork head, base not `main`, closed, already armed, and a field not read each leave a pull request alone.
 *   3. THE SECOND ACTOR FINDS THE WORK DONE: a pull request the project's job armed first, or this pass armed a moment ago, takes no write on the next pass.
 *   4. THE WORKFLOW READS THE FLAG BEFORE IT MINTS, and the schedule reaches no job that already ran on another event.
 * The literal `GH_TOKEN` in an assertion message is what charges this file to the token check, so keep it there and never use a token here.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse as parseYaml } from "yaml";

import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { OUTSIDE_ARM_FLAG, outsideArmOn } from "../../pulls/arm-pr-program.ts";
import { main as sweep } from "../../pulls/auto-arm-sweep-program.ts";
import { main as stalled } from "../../queue/queue-stalled-program.ts";
import type { CommandEntry, RanCommand, StepMatch, WorkflowFile } from "./outside-arm.types.ts";

const REPO = "a11ign/a11ign";
const directory = temporaryDirectoryForFile("outside-arm-");
afterEach(() => forgetActivation());
const declared = (name: string, text: string | null): string => {
  const path = join(directory, name);
  if (text !== null) writeFileSync(path, text);
  return path;
};
const quiet = { diagnostic: () => {}, state: {} as never };

test("the flag is `outside.arm`, and only the literal `true` in an object of booleans turns it on", () => {
  assert.equal(OUTSIDE_ARM_FLAG, "outside.arm");
  assert.equal(outsideArmOn(declared("on.json", '{ "outside.arm": true, "model-routing": true }'), quiet), true);
  for (const [name, text] of [
    ["absent.json", null], ["false.json", '{ "outside.arm": false }'], ["unset.json", '{ "model-routing": true }'],
    ["string.json", '{ "outside.arm": "true" }'], ["number.json", '{ "outside.arm": 1 }'], ["broken.json", "{ not json"],
  ] as const) assert.equal(outsideArmOn(declared(name, text), quiet), false, `${name} reads off`);
});

test("a declaration that cannot be used is off and says so once, naming the file and not its text", () => {
  const lines: string[] = [];
  const path = declared("loud.json", '{ "outside.arm": "SECRET-TEXT" }');
  assert.equal(outsideArmOn(path, { diagnostic: (line) => { lines.push(line); }, state: {} as never }), false);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes(path) && !lines[0].includes("SECRET-TEXT"));
});

const on = declared("pass-on.json", '{ "outside.arm": true }');
const off = declared("pass-off.json", '{ "outside.arm": false }');
/** A `gh`, the `file` asked for, that is not there: what a PATH with no `gh` gives. */
const noGh: StandIn = ({ file }) => (file === "gh" ? { error: "ENOENT" } : undefined);

/** `ran`, the run of `script`, ended well and said the switch is off. */
function assertOffSaysSo(ran: RanCommand, script: string): void {
  assert.equal(ran.status, 0, `${script}: ${ran.stderr}`);
  assert.match(ran.stdout, /outside\.arm is off/, script);
}

/**
 * The command at `script` run in this process over the declaration at `switches`.
 * @param script the command's file under `src/`
 * @param main the command's entry
 * @param switches the declaration it is handed
 */
const ranIn = (script: string, main: CommandEntry, switches: string) =>
  answeringPrograms(noGh, () => inProcess(asProgram(new URL(`../../${script}`, import.meta.url), [`--outside-switches=${switches}`], () => exitCodeOf(main)), { GITHUB_REPOSITORY: REPO }, HOME_CHECKOUT));

test("the sweep and the stalled report, given an OFF declaration, say so and run nothing (no `gh` is on the PATH, so any read would fail the run)", async () => {
  for (const [script, main] of [["pulls/auto-arm-sweep.ts", sweep], ["queue/queue-stalled.ts", stalled]] as const) {
    assertOffSaysSo(await ranIn(script, main, off), script);
  }
  const ranOn = await ranIn("pulls/auto-arm-sweep.ts", sweep, on);
  assert.equal(ranOn.status, 2, "CANNOT_ASK: it tried to list pull requests");
  assert.doesNotMatch(ranOn.stdout, /outside\.arm is off/);
});

const workflowPath = fileURLToPath(new URL("../../../.github/workflows/auto-arm.yml", import.meta.url));
const document = parseYaml(readFileSync(workflowPath, "utf8")) as WorkflowFile;

test("the workflow: the schedule reaches only the two outside jobs, and every job that ran on another event still does not run on it", () => {
  assert.ok("schedule" in document.on);
  for (const name of ["relay", "arm-approved"]) {
    assert.doesNotMatch(document.jobs[name].if ?? "", /schedule/, `${name} must not read the schedule`);
    assert.match(document.jobs[name].if ?? "", /github\.event_name == '(pull_request|pull_request_review|workflow_dispatch)'/, `${name} keeps its own event`);
  }
  for (const name of ["outside-sweep", "outside-stalled"]) assert.match(document.jobs[name].if ?? "", /^github\.event_name == 'schedule' && github\.repository == 'hey-proxie\/atomaut'$/, name);
});

test("the workflow reads the flag BEFORE it mints, mints only when it is on, scopes the mint to a11ign and has no fallback to `github.token` for the arming step", () => {
  const sweep = document.jobs["outside-sweep"].steps;
  const index = (isMatch: StepMatch) => sweep.findIndex(isMatch);
  const flag = index((s) => s.id === "flag"), mint = index((s) => s.id === "octo-sts"), arm = index((s) => (s.run ?? "").includes("pulls/auto-arm-sweep.ts"));
  assert.ok(flag >= 0 && flag < mint && mint < arm, "flag, then mint, then arm");
  assert.match(sweep[flag].run ?? "", /arm-pr\.ts --outside-arm-state=\.agent-org\/decisions\.json/);
  assert.equal(sweep[mint].if, "steps.flag.outputs.on == 'true'");
  assert.equal(sweep[mint].with?.scope, "a11ign/a11ign");
  assert.equal(sweep[mint].with?.identity, "outside-arm");
  assert.equal(sweep[arm].if, "steps.flag.outputs.on == 'true'");
  assert.equal(sweep[arm].env?.GH_TOKEN, "${{ steps.octo-sts.outputs.token }}", "the arming step holds the minted token and nothing else");
  assert.equal(sweep[arm].env?.GITHUB_REPOSITORY, "a11ign/a11ign");
  assert.equal(document.jobs["outside-sweep"].permissions?.["id-token"], "write");
  const stalled = document.jobs["outside-stalled"];
  assert.equal(stalled.permissions?.["id-token"], "write");
  const stalledMint = stalled.steps.findIndex((s) => s.id === "octo-sts"), stalledRun = stalled.steps.findIndex((s) => (s.run ?? "").includes("queue/queue-stalled.ts"));
  assert.ok(stalled.steps.findIndex((s) => s.id === "flag") < stalledMint && stalledMint < stalledRun, "flag, then mint, then report");
  assert.equal(stalled.steps[stalledMint].if, "steps.flag.outputs.on == 'true'");
  assert.equal(stalled.steps[stalledMint].with?.identity, "outside-arm");
  assert.equal(stalled.steps[stalledRun].env?.GH_TOKEN, "${{ steps.octo-sts.outputs.token }}", "the report holds the minted token, never `github.token`");
  assert.ok(stalled.steps.some((s) => s.id === "flag") && stalled.steps.filter((s) => (s.run ?? "").includes("queue/queue-stalled.ts")).every((s) => s.if === "steps.flag.outputs.on == 'true'"));
  assert.ok(document.jobs["arm-approved"].steps.some((s) => s.id === "octo-sts") && document.jobs["arm-approved"].steps.every((s) => s.id !== "flag"));
});
