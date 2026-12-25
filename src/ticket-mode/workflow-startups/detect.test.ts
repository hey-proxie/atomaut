// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over runs in memory, and the package manifest read from disk
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import { declaredEvents, STUCK_AFTER, stillStuck, stuckWorkflows, withoutUndeclared, workflowTarget } from "./detect.ts";
import type { DeclaredEvents } from "./detect.types.ts";
import type { PackageDependencies, WorkflowSetup } from "./detect.types.ts";

const MINUTE = 60 * 1000;
const T0 = Date.parse("2026-12-04T18:29:00.000Z");
const WORKFLOW = ".github/workflows/dependabot-auto.yml";

/** Run `runId` of dependabot-auto on `pull_request_target`, created `minutes` after T0, ended `conclusion`. */
const run = (runId: number, minutes: number, conclusion: string | null): WorkflowRunBrief => ({
  workflow: WORKFLOW, name: "dependabot-auto", runId, url: `https://github.com/a11ign/agent-org/actions/runs/${runId}`, event: "pull_request_target", conclusion, createdAt: T0 + minutes * MINUTE,
});

/** Three runs of one workflow, newest first, all `startup_failure`: the ticket's fixture. */
const THREE_FAILED = [run(3, 20, "startup_failure"), run(2, 10, "startup_failure"), run(1, 0, "startup_failure")];

const ciWorkflowRun = (runId: number, minutes: number, conclusion: string) => ({ ...run(runId, minutes, conclusion), workflow: ".github/workflows/ci.yml", name: "ci", event: "pull_request" });

const autoArmRun = (runId: number, minutes: number) => ({ ...run(runId, minutes, "startup_failure"), workflow: ".github/workflows/auto-arm.yml", name: "auto-arm" });

const declaredAs = (entry: ReadonlySet<string> | "missing" | null): DeclaredEvents => new Map([[WORKFLOW, entry]]);

test("A11-534: three startup_failure runs of one workflow are one stuck workflow, naming it, its event, the oldest of the three as the first failing run, and the streak", () => {
  assert.equal(STUCK_AFTER, 3);
  const stuck = stuckWorkflows(THREE_FAILED);
  assert.equal(stuck.length, 1);
  const [only] = stuck;
  assert.deepEqual([only.workflow, only.name, only.event, only.streak, only.first.runId, only.newest.runId], [WORKFLOW, "dependabot-auto", "pull_request_target", 3, 1, 3]);
});

test("A11-534: one success among the newest three is nothing to report, wherever it is", () => {
  for (const at of [0, 1, 2]) {
    const runs = THREE_FAILED.map((each, index) => (index === at ? { ...each, conclusion: "success" } : each));
    assert.deepEqual(stuckWorkflows(runs), [], `the success at ${at}`);
  }
  assert.deepEqual(stuckWorkflows([run(3, 20, "skipped"), ...THREE_FAILED.slice(1)]), [], "a run that started and skipped its jobs started");
});

test("A11-534: two failures are not yet stuck, and a longer streak counts back to the newest run that started", () => {
  assert.deepEqual(stuckWorkflows(THREE_FAILED.slice(0, 2)), []);
  const stuck = stuckWorkflows([run(5, 40, "startup_failure"), run(4, 30, "startup_failure"), ...THREE_FAILED, run(0, -10, "success"), run(-1, -20, "startup_failure")]);
  assert.deepEqual(stuck.map(({ streak, first }) => [streak, first.runId]), [[5, 1]]);
});

test("A11-534: a run still going says nothing and is passed over, and the runs are ordered by when they were created, not as listed", () => {
  assert.deepEqual(stuckWorkflows([run(4, 30, null), ...THREE_FAILED]).map(({ streak, newest }) => [streak, newest.runId]), [[3, 3]]);
  assert.deepEqual(stuckWorkflows(THREE_FAILED.toReversed()).map(({ first, newest }) => [first.runId, newest.runId]), [[1, 3]]);
});

test("A11-534: a trigger that never starts is found beside one of the same workflow that does, as dependabot-auto's pull_request_target was beside its workflow_run", () => {
  const started = [{ ...run(13, 25, "skipped"), event: "workflow_run" }, { ...run(12, 15, "success"), event: "workflow_run" }, { ...run(11, 5, "skipped"), event: "workflow_run" }];
  const stuck = stuckWorkflows([...started, ...THREE_FAILED]);
  assert.deepEqual(stuck.map(({ event, streak }) => [event, streak]), [["pull_request_target", 3]]);
});

test("A11-534: each stuck workflow of a repository is reported once, the most recently failing first, and a healthy one is not", () => {
  const stuck = stuckWorkflows([autoArmRun(23, 50), ciWorkflowRun(32, 45, "success"), autoArmRun(22, 40), ciWorkflowRun(31, 35, "failure"), autoArmRun(21, 30), ...THREE_FAILED, ciWorkflowRun(30, 5, "startup_failure")]);
  assert.deepEqual(stuck.map(({ workflow }) => workflow), [".github/workflows/auto-arm.yml", WORKFLOW]);
});

test("A11-534: a trigger stuck before stays stuck when its failures have left the runs read, and keeps its first failing run", () => {
  const [before] = stuckWorkflows(THREE_FAILED);
  const others = [{ ...run(40, 60, "success"), workflow: ".github/workflows/ci.yml", event: "push" }];
  assert.deepEqual(stillStuck([before], others).map(({ streak, first }) => [streak, first.runId]), [[3, 1]]);
  assert.deepEqual(stillStuck([before], [run(5, 40, "startup_failure"), run(4, 30, "startup_failure"), THREE_FAILED[0]]).map(({ streak, first, newest }) => [streak, first.runId, newest.runId]), [[5, 1, 5]],
    "the failures read since its newest run are added to the streak");
});

test("A11-534: a run on the stuck trigger that started clears it, and a trigger not stuck before needs three failures of its own", () => {
  const [before] = stuckWorkflows(THREE_FAILED);
  assert.deepEqual(stillStuck([before], [run(4, 30, "success")]), []);
  assert.deepEqual(stillStuck([before], [run(5, 40, "startup_failure"), run(4, 30, "success")]), [], "a failure after it is a new streak, too short yet");
  assert.deepEqual(stillStuck([], THREE_FAILED.slice(0, 2)), []);
});

test("A11-554: a stuck workflow's target is its repository and its workflow file, whatever its event, so one ticket covers it", () => {
  const [stuck] = stuckWorkflows(THREE_FAILED);
  assert.equal(workflowTarget("a11ign/agent-org", stuck), `a11ign/agent-org:${WORKFLOW}`);
  const [onAnotherEvent] = stuckWorkflows(THREE_FAILED.map((each) => ({ ...each, event: "workflow_run" })));
  assert.equal(onAnotherEvent.event, "workflow_run");
  assert.equal(workflowTarget("a11ign/agent-org", onAnotherEvent), workflowTarget("a11ign/agent-org", stuck));
});

test("A11-605: declaredEvents reads the string, list and map forms of `on:`, as the events a workflow declares", () => {
  assert.deepEqual(declaredEvents("name: ci\non: push\njobs: {}\n"), new Set(["push"]));
  assert.deepEqual(declaredEvents("on: [push, pull_request]\njobs: {}\n"), new Set(["push", "pull_request"]));
  assert.deepEqual(declaredEvents("on:\n  workflow_run:\n    workflows: [ci]\n    types: [completed]\n  workflow_dispatch:\njobs: {}\n"), new Set(["workflow_run", "workflow_dispatch"]));
});

test("A11-605: declaredEvents reads the key `on` as the string \"on\", never the boolean true that YAML 1.1 makes of it", () => {
  assert.deepEqual(declaredEvents("on:\n  pull_request_target:\n    types: [opened]\njobs: {}\n"), new Set(["pull_request_target"]));
  assert.equal(declaredEvents("true:\n  push:\njobs: {}\n"), null, "a workflow keyed `true` has no `on:`");
});

/** The process warnings emitted while `work` runs and the event loop turns once more. */
async function warningsDuring(work: WorkflowSetup): Promise<string[]> {
  const warnings: string[] = [];
  const listener = (warning: Error): void => void warnings.push(warning.message);
  process.on("warning", listener);
  work();
  await new Promise((resolve) => setImmediate(resolve));
  process.off("warning", listener);
  return warnings;
}

test("HEY-112: declaredEvents warns nobody about a workflow file that `yaml` finds a doubtful tag in, at each read of a board that reads every 10 minutes", async () => {
  const text = "on: push\nenv: !unknown-tag x\njobs: {}\n";
  assert.deepEqual(declaredEvents(text), new Set(["push"]), "the tag is doubtful, and the file still says what it declares");
  assert.deepEqual(await warningsDuring(() => declaredEvents(text)), []);
});

test("A11-605: declaredEvents answers null for text that does not parse, and for a file with no readable `on:`", () => {
  for (const text of ["on: [unclosed\n", "on: { a: 1\non: 2\n", "", "just text", "- on\n- push\n", "name: ci\njobs: {}\n", "on:\njobs: {}\n", "on: [push, 3]\n", "on: 3\n"]) assert.equal(declaredEvents(text), null, JSON.stringify(text));
});

test("A11-605: withoutUndeclared drops a stuck trigger whose file is missing or whose `on:` lacks its event, and keeps one whose file declares it", () => {
  const [stuck] = stuckWorkflows(THREE_FAILED);
  const keptBy = (entry: ReadonlySet<string> | "missing" | null) => withoutUndeclared([stuck], declaredAs(entry));
  assert.deepEqual(keptBy("missing"), []);
  assert.deepEqual(keptBy(new Set(["workflow_run"])), []);
  assert.deepEqual(keptBy(new Set(["pull_request_target", "workflow_run"])), [stuck]);
});

test("A11-605: withoutUndeclared keeps a stuck trigger it could not tell about: a null entry, or no entry at all, and a file other than its own does not drop it", () => {
  const [stuck] = stuckWorkflows(THREE_FAILED);
  assert.deepEqual(withoutUndeclared([stuck], new Map([[WORKFLOW, null]])), [stuck]);
  assert.deepEqual(withoutUndeclared([stuck], new Map()), [stuck]);
  assert.deepEqual(withoutUndeclared([stuck], new Map([[".github/workflows/ci.yml", "missing"]])), [stuck]);
});

test("A11-605: withoutUndeclared judges each trigger on its own event: a workflow stuck on one event that its file still declares is kept beside one it no longer declares", () => {
  const onRun = THREE_FAILED.map((each) => ({ ...each, event: "workflow_run" }));
  const stuck = stuckWorkflows([...THREE_FAILED, ...onRun.map((each) => ({ ...each, runId: each.runId + 10 }))]);
  assert.equal(stuck.length, 2);
  const onlyWorkflowRun: DeclaredEvents = new Map([[WORKFLOW, new Set(["workflow_run"])]]);
  const kept = withoutUndeclared(stuck, onlyWorkflowRun);
  assert.deepEqual(kept.map(({ event }) => event), ["workflow_run"]);
});

test("A11-605: yaml is a runtime dependency, because detect.ts imports it and a host update installs with --prod", () => {
  const manifest: PackageDependencies = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
  assert.match(manifest.dependencies.yaml ?? "", /^\^2\./);
  assert.equal(manifest.devDependencies.yaml, undefined);
});
