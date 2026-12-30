/**
 * A `check:changed` TEST STAGE THAT EXITS 0 PASSES ONLY WITH A RESULT FOR EVERY FILE IT ASKED FOR (HEY-577).
 *
 * The stage is the command's own, and rstest is a stand-in that writes the report the case names, so no program is started.
 */
import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { CheckPlan } from "../../../scripts/check-changed/check-plan-program.ts";
import type { InlineStage } from "../../../scripts/check-changed/check-stages.types.ts";
import { stagesOf, suiteEnvironment } from "../../../scripts/check-changed/stages.ts";
import { SUMMARY_REPORT_ENV, unfinishedVerdict } from "../../../scripts/check-changed/test-reuse.ts";
import { present } from "../../lib/present.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { StageRstest, StageSaid } from "./check-changed-unfinished.types.ts";

const SELECTED = ["src/a.test.ts", "src/b.test.ts"];

const selected: CheckPlan["tests"] = { kind: "selected", tests: SELECTED.map((file) => ({ file, why: "it changed" })), unreached: [] };
const wholeSuite: CheckPlan["tests"] = { kind: "fallback", fallbacks: [{ path: "package.json", why: "why" }] };

/** Run the `tests` stage for `tests` with an rstest that exits with `exit` and reports `reported`, or writes no report when that is undefined. */
function testStage(tests: CheckPlan["tests"], reported: readonly string[] | undefined, exit = 0): StageSaid {
  const root = temporaryDirectory("check-unfinished-");
  mkdirSync(join(root, "node_modules"));
  const out = join(root, "out");
  const status = runStage(testsStageOf(root, tests), out, rstestSays(reported, exit));
  return { status, said: readFileSync(out, "utf8") };
}

function testsStageOf(root: string, tests: CheckPlan["tests"]): InlineStage {
  const plan: CheckPlan = { base: "0".repeat(40), changed: [], lint: { kind: "files", files: [] }, tests, suite: 2 };
  const stage = present(stagesOf(root, plan).find(({ name }) => name === "tests"), "the tests stage");
  assert.equal(stage.kind, "inline");
  return stage as InlineStage;
}

/** What `stage` answers with its output going to the file `out`, over the stand-in `rstest`. */
function runStage(stage: InlineStage, out: string, rstest: StageRstest): number {
  const descriptor = openSync(out, "w");
  const status = answeringProgramsSync(({ file, env: environment }) => (file === "rstest" ? rstest(environment) : undefined), () => stage.run(descriptor));
  closeSync(descriptor);
  return status;
}

/** An rstest that writes a report of `reported`, or none when that is undefined, and exits with `exit`. */
function rstestSays(reported: readonly string[] | undefined, exit: number): StageRstest {
  return (environment) => {
    if (reported !== undefined) writeFileSync(present(environment[SUMMARY_REPORT_ENV], "the report's path"), JSON.stringify({ files: reported.map((testPath) => ({ testPath, status: "pass" })) }));
    return { status: exit };
  };
}

test("HEY-577: the test stage of a run that did not exit 0 keeps that status and adds no line of its own", () => {
  const ran = testStage(selected, undefined, 143);
  assert.equal(ran.status, 143);
  assert.doesNotMatch(ran.said, /VERDICT/);
});

testEach("HEY-577: the test stage of a run that exits 0", [
  { name: "with no report fails", tests: selected, reported: undefined, status: 1, says: /^VERDICT fail: the run exited 0 and left no report of its test files, so it is not a pass$/m },
  { name: "with a selected file left out fails and names it", tests: selected, reported: ["src/a.test.ts"], status: 1, says: /^VERDICT fail: 1 of 2 files has no result: src\/b\.test\.ts$/m },
  { name: "with every selected file reported passes", tests: selected, reported: SELECTED, status: 0, says: /^(?![\s\S]*VERDICT)/ },
  { name: "over the whole suite needs only a report", tests: wholeSuite, reported: ["src/a.test.ts"], status: 0, says: /^(?![\s\S]*VERDICT)/ },
  { name: "over the whole suite with no report fails", tests: wholeSuite, reported: undefined, status: 1, says: /left no report/ },
], ({ tests, reported, status, says }) => {
  const ran = testStage(tests, reported);
  assert.equal(ran.status, status);
  assert.match(ran.said, says);
});

test("HEY-577: the line of a run asked for one file says file, not files", () => {
  assert.equal(unfinishedVerdict('{"files":[]}', ["src/a.test.ts"]), "VERDICT fail: 1 of 1 file has no result: src/a.test.ts");
});

testEach("HEY-577: the line names at most 20 files and counts the rest", [
  { name: "20 are all named", count: 20, ends: /src\/19\.test\.ts$/ },
  { name: "21 are cut", count: 21, ends: /src\/19\.test\.ts and 1 more$/ },
], ({ count, ends }) => {
  const files = Array.from({ length: count }, (_, at) => `src/${at}.test.ts`);
  assert.match(present(unfinishedVerdict('{"files":[]}', files), "a red line"), ends);
});

testEach("HEY-577: the suite is not run as inside an rstest worker, which would leave it with no report", [
  { name: "the worker's mark is dropped", variable: "RSTEST_WORKER_ID", kept: false },
  { name: "another of the same beginning stays", variable: "RSTEST_WORKER_IDS", kept: true },
], ({ variable, kept }) => {
  assert.equal(Object.hasOwn(suiteEnvironment({ [variable]: "1" }), variable), kept);
});
