// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here calls `gh`; the project's script is a fixture that writes a file, and every other read is injected
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { COMMANDS } from "../commands.ts";
import { OUTSIDE_REPORTS_SWITCH, REPORTS, declaredReport, exitCodeOf, outsideReport } from "./outside-reports.ts";
import { isOutsideReportsOn as outsideReportsOn, isScriptPathUsable as scriptPathUsable } from "./outside-reports.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { OutsideReportsDependencies, RanRecord, WorkflowStep } from "./outside-reports.types.ts";

const ON = { [OUTSIDE_REPORTS_SWITCH]: true };
const declaration = (reports: unknown): string => JSON.stringify({ units: { reports } });
const DECLARED = declaration({ "ci-health": { script: "scripts/ci-health.ts", args: ["--post"] }, "token-cost": { script: "scripts/token-cost.ts", args: ["--post"] } });

const tripwire = (what: string) => () => { throw new Error(`${what} was reached with the flag off`); };

const assertOffIsAbsent = (switches: OutsideReportsDependencies["switches"]) => {
  const result = outsideReport("ci-health", [], { switches, onRunner: true, say: tripwire("say"), declaration: tripwire("declaration"), scriptExists: tripwire("scriptExists"), run: tripwire("run") });
  assert.deepEqual(result, { ran: false, why: "off" });
  assert.equal(outsideReportsOn(switches), false);
  assert.equal(exitCodeOf(result), 0, "off is not a fault");
};

test("1. OFF IS ABSENT: absent, false and a non-boolean all do nothing at all -- no declaration read, no script, no line", () => {
  for (const switches of [{}, { [OUTSIDE_REPORTS_SWITCH]: false }, { [OUTSIDE_REPORTS_SWITCH]: "true" as unknown as boolean }, { "outside.trunk": true }]) {
    assertOffIsAbsent(switches);
  }
  assert.equal(outsideReportsOn(ON), true, "CONTROL: the same reader says on for the boolean true");
});

test("2. ON runs the declared script with its declared arguments, then the caller's, and says how it ended", () => {
  const { deps: dependencies, ran, said } = rig();
  const result = outsideReport("token-cost", ["--week=2026-10-05"], dependencies);
  assert.deepEqual(ran, [{ script: "scripts/token-cost.ts", args: ["--post"], extra: ["--week=2026-10-05"] }]);
  assert.deepEqual(result, { ran: true, code: 0, line: "exit 0" });
  assert.deepEqual(said, ["outside-reports: token-cost: exit 0"]);
});

const assertDeclarationRefused = (text: string) => {
  const bad = rig({ declaration: () => text });
  const refused = outsideReport("ci-health", [], bad.deps);
  assert.equal(refused.ran === false && refused.why, "declaration-unusable", text);
  assert.equal(exitCodeOf(refused), 2);
  assert.equal(bad.ran.length, 0);
};

test("3. a report the project does not declare is not run: undeclared is quiet, a malformed or climbing declaration is a fault", () => {
  const undeclared = rig();
  const result = outsideReport("weekly-review", [], undeclared.deps);
  assert.equal(result.ran === false && result.why, "undeclared");
  assert.equal(exitCodeOf(result), 0);
  assert.equal(undeclared.ran.length, 0);
  for (const text of ["not json", declaration({ "ci-health": { script: "../elsewhere.ts" } }), declaration({ "ci-health": { script: "/etc/x.ts" } }), declaration({ "ci-health": { script: "--eval" } }), declaration({ "ci-health": { script: "a.ts", args: [1] } })]) {
    assertDeclarationRefused(text);
  }
  assert.equal(outsideReport("ci-health", [], rig({ declaration: () => null }).deps).ran, false, "an unreadable declaration runs nothing");
  assert.equal(scriptPathUsable("scripts/ci-health.ts"), true, "CONTROL: an ordinary relative path is usable");
  assert.equal(outsideReport("ci-health", [], rig({ scriptExists: () => false }).deps).ran, false, "a declared script that is not in the checkout runs nothing");
});

const assertWrongPlaceRefused = (name: string) => {
  const onRunner = rig({ onRunner: true, declaration: () => declaration({ [name]: { script: "scripts/x.ts" } }) });
  const refused = outsideReport(name, [], onRunner.deps);
  assert.equal(refused.ran === false && refused.why, "wrong-place", name);
  assert.equal(onRunner.ran.length, 0);
  const onHost = rig({ onRunner: false, declaration: () => declaration({ [name]: { script: "scripts/x.ts" } }) });
  assert.equal(outsideReport(name, [], onHost.deps).ran, true, `CONTROL: ${name} runs off a runner`);
};

test("4. a name outside the closed set is refused, and a HOST report is refused on a runner (it would post zero calls) but runs on the host", () => {
  const unknown = outsideReport("deploy", [], rig().deps);
  assert.equal(unknown.ran === false && unknown.why, "unknown-report");
  assert.equal(exitCodeOf(unknown), 2);
  const hostReports = Object.keys(REPORTS).filter((n) => REPORTS[n].where === "host");
  for (const name of hostReports) {
    assertWrongPlaceRefused(name);
  }
  const runnerReport = rig({ onRunner: true });
  assert.equal(outsideReport("ci-health", [], runnerReport.deps).ran, true, "CONTROL: a runner report runs on a runner");
  assert.deepEqual(Object.keys(REPORTS).toSorted(compareCodeUnits),["ci-health", "outsider-verdict", "token-cost", "weekly-review"]);
});

test("5. the exit is the script's: a verdict of 1 and a could-not-ask of 2 pass through, and a timeout (no code) is 2", () => {
  for (const [code, want] of [[0, 0], [1, 1], [2, 2], [null, 2]] as const) {
    const result = outsideReport("ci-health", [], rig({ run: () => ({ code, line: `exit ${code}` }) }).deps);
    assert.equal(exitCodeOf(result), want, `script exit ${code}`);
  }
});

/** A report kept as the real reports keep their contract: one post per period, the second finds it and says so. */
function keptReport() {
  const posted: string[] = [];
  const run = (_declared: unknown, extra: string[]) => {
    const week = extra.find((word) => word.startsWith("--week="))?.slice("--week=".length) ?? "2026-10-05";
    const said = posted.includes(week) ? `already posted for ${week}: posting nothing` : `posted for ${week}`;
    if (!posted.includes(week)) posted.push(week);
    return { code: 0, line: `exit 0 -- ${said}` };
  };
  return { run, posts: () => [...posted], deps: (): OutsideReportsDependencies => rig({ declaration: () => declaration({ "ci-health": { script: "scripts/report.mjs", args: [] } }), run }).deps };
}

function rig(over: Partial<OutsideReportsDependencies> = {}) {
  const ran: RanRecord[] = [];
  const said: string[] = [];
  const dependencies: OutsideReportsDependencies = {
    switches: ON, onRunner: false, say: (line) => { said.push(line); },
    declaration: () => DECLARED,
    scriptExists: () => true,
    run: (declared, extra) => { ran.push({ script: declared.script, args: declared.args, extra }); return { code: 0, line: "exit 0" }; },
    ...over,
  };
  return { deps: dependencies, ran, said };
}

test("6. THE SECOND ACTOR DOES NOTHING, IN BOTH ORDERS: the home after the project's job posts nothing, and the project's job after the home posts nothing", () => {
  const homeSecond = keptReport();
  homeSecond.run({ script: "scripts/report.mjs", args: [] }, []);
  const second = outsideReport("ci-health", [], homeSecond.deps());
  assert.equal(second.ran && second.line.includes("already posted"), true, "the home reports the script's own answer");
  assert.deepEqual(homeSecond.posts(), ["2026-10-05"], "one post, not two");

  const homeFirst = keptReport();
  const first = outsideReport("ci-health", [], homeFirst.deps());
  assert.equal(first.ran && first.line.includes("posted for 2026-10-05"), true);
  const jobSecond = homeFirst.run({ script: "scripts/report.mjs", args: [] }, []);
  assert.match(jobSecond.line, /already posted/);
  assert.deepEqual(homeFirst.posts(), ["2026-10-05"], "one post, not two");

  const nextWeek = outsideReport("ci-health", ["--week=2026-10-12"], homeFirst.deps());
  assert.equal(nextWeek.ran && nextWeek.line.includes("posted for 2026-10-12"), true, "CONTROL: a new period is not mistaken for done");
  assert.deepEqual(homeFirst.posts(), ["2026-10-05", "2026-10-12"]);
});

test("7. the command is registered, its script exists, and declaredReport reads exactly what units.reports holds", () => {
  assert.equal(COMMANDS["outside-reports"], "commands/outside/outside-reports-cli.ts");
  assert.ok(existsSync(new URL("../commands/outside/outside-reports-cli.ts", import.meta.url)));
  assert.deepEqual(declaredReport(DECLARED, "ci-health"), { script: "scripts/ci-health.ts", args: ["--post"] });
  assert.equal(declaredReport(DECLARED, "weekly-review"), "undeclared");
  assert.equal(declaredReport(JSON.stringify({ units: {} }), "ci-health"), "undeclared", "no reports block at all is undeclared, not a fault");
});

const workflow = parse(readFileSync(new URL("../../.github/workflows/org-reports.yml", import.meta.url), "utf8"));
const steps: WorkflowStep[] = workflow.jobs.report.steps;
const TOKEN = "secrets.OUTSIDE_REPORTS_TOKEN";

test("9. the workflow is shipped off twice, names no project, and runs on schedule and dispatch only", () => {
  assert.equal(workflow.jobs.report.if, "${{ vars.OUTSIDE_REPORTS_PROJECT != '' }}");
  assert.deepEqual(Object.keys(workflow.on).toSorted(compareCodeUnits),["schedule", "workflow_dispatch"], "nothing a change can trip");
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.ok(steps.some((step) => step.uses?.startsWith("actions/checkout") && step.with?.repository === "${{ vars.OUTSIDE_REPORTS_PROJECT }}"), "the project is the variable");
  assert.doesNotMatch(JSON.stringify(workflow), /a11ign/i, "no project is named in the workflow (the header comments name the epic's issue; the parsed workflow has no comments)");
  const options: string[] = workflow.on.workflow_dispatch.inputs.report.options;
  assert.deepEqual(options, Object.keys(REPORTS).filter((name) => REPORTS[name].where === "runner"), "a dispatch offers the runner reports only, none of the host ones");
});

test("10. THE TOKEN IS NOT LEFT WHERE THE PROJECT'S INSTALL CAN READ IT: no checkout persists credentials, and the token reaches the report step alone", () => {
  const checkouts = steps.filter((step) => step.uses?.startsWith("actions/checkout"));
  assert.equal(checkouts.length, 2);
  for (const step of checkouts) assert.equal(step.with?.["persist-credentials"], false, `${JSON.stringify(step.with)} must not persist its credential into .git/config`);
  const last = steps.length - 1;
  for (const [index, step] of steps.entries()) {
    const mentionsToken = JSON.stringify(step).includes(TOKEN);
    if (step.uses?.startsWith("actions/checkout") && step.with?.repository !== undefined) assert.equal(mentionsToken, true, "CONTROL: the project checkout is where the token is spent");
    else assert.equal(mentionsToken, index === last, `step ${index} (${step.uses ?? step.run?.split("\n", 1)[0]}): the token is in the report step and nowhere else`);
  }
  const install = steps.findIndex((step) => step.run?.includes("pnpm install"));
  assert.ok(install > 0 && install < last, "CONTROL: the project's install runs before the report step, which is why a persisted credential would be readable");
});
