/**
 * HEY-596: `test-leftovers-macos.yml` RUNS ON A MAC ONLY WHERE THAT IS CHEAP: on request, and on a pull request that changes what it checks. macOS minutes cost about ten times Linux's, so its triggers are
 * the contract, as `launchd-macos-workflow.test.ts` says of its own.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import type { WorkflowStep } from "../launchd-macos/launchd-macos-workflow.test.types.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const WORKFLOW = ".github/workflows/test-leftovers-macos.yml";
const workflow = parse(readFileSync(`${ROOT}${WORKFLOW}`, "utf8"));
const job = workflow.jobs.leftovers;

test("HEY-596: it runs on request and on a pull request, never on a push or a schedule", () => {
  assert.deepEqual(Object.keys(workflow.on).toSorted((a, b) => a.localeCompare(b)), ["pull_request", "workflow_dispatch"]);
  assert.deepEqual(workflow.on.pull_request.types, ["opened", "synchronize", "reopened", "ready_for_review"]);
});

test("HEY-596: a pull request starts it only when it changes the idle file, what the proof runs, or the workflow, and each path exists", () => {
  const paths: string[] = workflow.on.pull_request.paths;
  assert.deepEqual(paths, [
    "src/packaging/suite-slots/suite-slot-idle.e2e.test.ts", "src/packaging/suite-slots/suite-slot-idle.test.support.ts", "src/packaging/suite-slots/suite-slot-idle-leftovers.e2e.test.ts",
    "src/packaging/suite-slots/suite-slot-idle-leftovers-fixture.ts", "src/packaging/slot-ceiling/slot-ceiling.test.support.ts", "src/lib/test-runs/needs-proc.ts", WORKFLOW,
  ]);
  assert.deepEqual(paths.filter((path) => !existsSync(`${ROOT}${path}`)), []);
});

test("HEY-596: the job is a Mac's, skips a draft, stops after 10 minutes, reads only, and runs the proof and then the idle file", () => {
  assert.equal(job["runs-on"], "macos-latest");
  assert.equal(job.if, "github.event_name != 'pull_request' || !github.event.pull_request.draft");
  assert.equal(job["timeout-minutes"], 10);
  assert.deepEqual(workflow.permissions, { contents: "read" });
  const commands: string[] = job.steps.map((step: WorkflowStep) => step.run).filter(Boolean);
  assert.equal(commands.length, 2);
  assert.match(commands[0], /suite-slot-idle-leftovers\.e2e\.test\.ts$/);
  assert.match(commands[1], /suite-slot-idle\.e2e\.test\.ts[\s\S]*test -z "\$left"$/m);
});
