/** HEY-698: the job that runs the terminals on the real hc runs when their code changes and each night, and cannot pass without running them. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { HOST_ONLY } from "../../../scripts/host-tests/groups.ts";
import { runOf } from "../../lib/workflow-file.test.support.ts";
import type { WorkflowFile } from "../../lib/workflow-file.types.ts";
import type { Triggers } from "./herdr-core-workflow.test.types.ts";

const ROOT = new URL("../../../", import.meta.url);
const workflow: WorkflowFile = parse(readFileSync(new URL(".github/workflows/herdr-core.yml", ROOT), "utf8"));
const on = workflow.on as Triggers;
const job = workflow.jobs.contract;

/** Whether the folder or file a `path` filter names is in the tree. */
function isThere(path: string): boolean {
  const named = new URL(path.replace(/\/\*\*$/, ""), ROOT);
  return existsSync(fileURLToPath(named));
}

test("HEY-698: it runs for the code it tests, each night and by hand", () => {
  for (const path of ["src/ticket-mode/terminals/core/**", "scripts/herdr-core/**", ".github/workflows/herdr-core.yml"]) assert.ok(on.pull_request.paths.includes(path), path);
  const missing = on.pull_request.paths.filter((path) => !isThere(path));
  assert.deepEqual(missing, []);
  assert.deepEqual(on.schedule, [{ cron: "47 3 * * *" }]);
  assert.equal(on.workflow_dispatch, null);
});

test("HEY-698: it is not run on a draft, and is held to ten minutes", () => {
  assert.ok(on.pull_request.types.includes("ready_for_review"));
  assert.equal(job.if, "${{ !github.event.pull_request.draft }}");
  assert.equal(job["timeout-minutes"], 10);
});

test("HEY-698: the pinned archive is downloaded before the tests, which fail when one is skipped or none ran", () => {
  const runs = job.steps.map((step) => step.run ?? "");
  const downloaded = runs.findIndex((run) => run.includes("scripts/herdr-core/download.ts"));
  assert.ok(downloaded !== -1 && downloaded < runs.length - 1);
  const last = runOf(job.steps.at(-1));
  for (const said of ["src/ticket-mode/terminals/core/**/*.host.e2e.test.ts", "grep -qx '# skipped 0'", "! grep -qx '# tests 0'", "ATOMAUT_HC_ARCHIVE="]) assert.ok(last.includes(said), said);
});

test("HEY-698: no host group runs these files, and each says which job does", () => {
  const taken = Object.entries(HOST_ONLY).filter(([file]) => file.startsWith("src/ticket-mode/terminals/core/"));
  assert.ok(taken.length > 0);
  for (const [, reason] of taken) assert.match(reason, /herdr-core\.yml/);
});
