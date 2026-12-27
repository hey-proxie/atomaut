/**
 * The host's own decisions file may carry `outside.acceptance`, so the tick test hands the outside switches in empty and pins only the env switches.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { OUTSIDE_GUARDS_FLAG, doesDeclareTreeWideGuard, guardSweepJobOf, isOutsideGuardsOn, runTreeWideGuards, shadowGuardsVerdict, treeWideGuardFilesIn } from "./guards/tree-wide-guard-org-side.ts";
import { answeringProgramsSync } from "./stand-ins/stand-in-programs.test.support.ts";
import type { SeenCommand } from "./tree-wide-guard.types.ts";
import type { OrgSideVerdict } from "../specs/acceptance-commands.types.ts";

const MARKED = `import { test } from "node:test";\nimport { declareTreeWideGuard } from "@hey-proxie/toolchain/lib/tree-wide-guard";\ndeclareTreeWideGuard();\ntest("x", () => {});\n`;
const HEAD = "1111111111111111111111111111111111111111";
const BASE = "a11ign/a11ign";
const agentPr = (over: Record<string, unknown> = {}) => ({ number: 7, headRefName: "agent/some-row-1503", headRefOid: HEAD, isCrossRepository: false, body: "x",
  headRepository: { nameWithOwner: BASE }, author: { login: "a11ign-worker[bot]" }, ...over });
test("(1503 a) a file declares itself a tree-wide guard by IMPORTING the marker AND CALLING it, from either declared specifier, and by nothing else", () => {
  assert.equal(doesDeclareTreeWideGuard(MARKED), true, "POSITIVE CONTROL: the marked fixture is seen");
  assert.equal(doesDeclareTreeWideGuard(MARKED.replace("@hey-proxie/toolchain/lib/tree-wide-guard", "agent-org/tree-wide-guard")), true, "the tool's own declared export is the second specifier");
  assert.equal(doesDeclareTreeWideGuard(MARKED.replace("declareTreeWideGuard();\n", "")), false, "imported and never called is not a declaration");
  assert.equal(doesDeclareTreeWideGuard(`declareTreeWideGuard();\n`), false, "called with no import of it is not a declaration");
  assert.equal(doesDeclareTreeWideGuard(`// import { declareTreeWideGuard } from "@hey-proxie/toolchain/lib/tree-wide-guard";\n// declareTreeWideGuard();\n`), false, "a comment is not one");
  assert.equal(doesDeclareTreeWideGuard(`const s = "import { declareTreeWideGuard } from '@a11ign/other';"; declareTreeWideGuard();`), false, "another module's specifier is not the marker");
});

test("(1503 b2) by default the listing is git's tracked `*.test.ts` files of `cwd`, and no untracked one is asked for", () => {
  const listed = answeringProgramsSync(({ file, args, cwd }) => (cwd === "/checkout" && file === "git" && args.join(" ") === "ls-files *.test.ts" ? { stdout: "a.test.ts\n" } : { status: 1 }),
    () => treeWideGuardFilesIn("/checkout", { readFile: () => MARKED }));
  assert.deepEqual(listed, ["a.test.ts"]);
});

test("(1503 c2) with the project's rstest config the guards run under THE PROJECT'S runner and its VERDICT line is what is read: absent, fail, REFUSED, or fewer files than asked is not a pass", () => {
  const files = ["packages/guards/a.test.ts", "packages/guards/b.test.ts"];
  const through = (stdout: string, status: number | null = 0) => {
    const seen: SeenCommand = {};
    const run = runTreeWideGuards(files, "/nowhere", { exists: (path) => path.endsWith("scripts/rstest/rstest.config.ts"), env: {},
      spawn: (command, arguments_) => { Object.assign(seen, { command, args: arguments_ }); return { status, stdout }; } });
    return { run, seen };
  };
  const pass = through("noise\nVERDICT pass: 48 tests in 2 files\n");
  assert.equal(pass.run.ok, true, pass.run.lines.join("\n"));
  assert.equal(pass.run.ran, 48);
  const joined = [pass.seen.command, ...(pass.seen.args ?? [])].join(" ");
  assert.match(joined, /rstest run --config scripts\/rstest\/rstest\.config\.ts packages\/guards\/a\.test\.ts packages\/guards\/b\.test\.ts$/, "the project's runner, over exactly the discovered files");
  assert.doesNotMatch(joined, /--test/, "not node's runner");
  assert.equal(through("VERDICT fail: 48 tests in 2 files\n", 1).run.ok, false);
  assert.equal(through("VERDICT REFUSED: 0 tests in 2 files\n", 1).run.ok, false);
  assert.equal(through("VERDICT pass: 48 tests in 2 files\n", 1).run.ok, false, "a verdict line over a failing exit is not a pass");
  const none = through("all good, trust me\n");
  assert.equal(none.run.ok, false, "exit 0 and no VERDICT line: an unread verdict is not a pass");
  assert.match(none.run.lines.join("\n"), /no VERDICT line/);
  const short = through("VERDICT pass: 12 tests in 1 files\n");
  assert.equal(short.run.ok, false, "one of two guard files ran: that is not a pass");
  assert.match(short.run.lines.join("\n"), /1 of 2 guard file/);
  assert.equal(through("VERDICT pass: 0 tests in 2 files\n").run.ok, false, "zero tests is not a pass");
});

const ON = { [OUTSIDE_GUARDS_FLAG]: true };
const verdictFor = (kind: OrgSideVerdict["kind"]) => { const calls: unknown[] = []; return { calls, verdictOf: (pr: unknown) => { calls.push(pr); return { kind, head: HEAD, lines: [], why: kind } as OrgSideVerdict; } }; };

test("(1580 a) the flag is `outside.guards`, and only a literal true turns it on", () => {
  assert.equal(OUTSIDE_GUARDS_FLAG, "outside.guards");
  assert.equal(isOutsideGuardsOn({ "outside.guards": true }), true, "POSITIVE CONTROL");
  for (const off of [{}, { "outside.guards": false }, { "outside.guards": "true" }, { "outside.guards": 1 }, { "outside.acceptance": true }, null, undefined]) {
    assert.equal(isOutsideGuardsOn(off as never), false, JSON.stringify(off));
  }
});

test("(1580 b) OFF the home does nothing: the verdict is never asked for; ON, the same seam is called once", () => {
  for (const switches of [{}, { [OUTSIDE_GUARDS_FLAG]: false }, undefined]) {
    const { calls, verdictOf } = verdictFor("fail");
    assert.deepEqual([shadowGuardsVerdict(agentPr(), { switches, job: null, verdictOf }), calls.length], [{ on: false }, 0]);
  }
  const { calls, verdictOf } = verdictFor("pass");
  assert.equal(shadowGuardsVerdict(agentPr(), { switches: ON, job: null, verdictOf }).on, true, "CONTROL");
  assert.equal(calls.length, 1);
});

test("(1580 c) ON is SHADOW: a failing verdict blocks nothing, and is compared with the job's by pass or fail alone", () => {
  const cases: [OrgSideVerdict["kind"], "pass" | "fail" | null, string][] = [["pass", "pass", "agree"], ["fail", "fail", "agree"], ["pass", "fail", "disagree"],
    ["fail", "pass", "disagree"], ["pass", null, "not-compared"], ["not-run", "pass", "not-compared"]];
  for (const [kind, job, agreement] of cases) {
    const shadow = shadowGuardsVerdict(agentPr(), { switches: ON, job, verdictOf: verdictFor(kind).verdictOf });
    assert.deepEqual(shadow.on && [shadow.blocks, shadow.agreement], [false, agreement], `${kind} vs ${job}: a shadow verdict holds nothing, even a fail`);
  }
});

test("(1580 e) the job's verdict is the `guardSweep` check alone: its conclusion maps to pass/fail, and absence, a pending run or another check's failure is null", () => {
  assert.equal(guardSweepJobOf([{ name: "guardSweep", conclusion: "SUCCESS" }]), "pass", "POSITIVE CONTROL");
  assert.equal(guardSweepJobOf([{ name: "ci / guardSweep", conclusion: "FAILURE" }]), "fail");
  assert.equal(guardSweepJobOf([{ name: "guardSweep", conclusion: "TIMED_OUT" }]), "fail");
  for (const rollup of [[], null, undefined, [{ name: "guardSweep", conclusion: "" }], [{ name: "guardSweep", conclusion: "CANCELLED" }], [{ name: "ts", conclusion: "SUCCESS" }], [{ name: "notguardSweep", conclusion: "SUCCESS" }]]) {
    assert.equal(guardSweepJobOf(rollup as never), null, JSON.stringify(rollup));
  }
});
