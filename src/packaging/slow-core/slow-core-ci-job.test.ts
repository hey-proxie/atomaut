/** HEY-441: the `slow-core` job runs on every event, is limited to 5 minutes, installs nothing for a change that affects no file, and blocks the merge through `gate`. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { needsOf, runOf } from "../../lib/workflow-file.test.support.ts";
import type { WorkflowFile, WorkflowStep } from "../../lib/workflow-file.types.ts";

const CI_YML = fileURLToPath(new URL("../../../.github/workflows/ci.yml", import.meta.url));
const ci: WorkflowFile = parse(readFileSync(CI_YML, "utf8"));
const job = ci.jobs["slow-core"];
const stepRunning = (text: string) => job.steps.find((step) => step.run?.includes(text));
const installOf = (steps: WorkflowStep[]): string[] => steps.flatMap((step) => step.run?.split("\n") ?? []).map((text: string) => text.trim()).filter((text: string) => /^(?:npm|pnpm) install\b/.test(text));

test("the job has no `if:`, so it is never skipped, and is limited to 5 minutes beside the other jobs", () => {
  assert.equal(job.if, undefined);
  assert.equal(job.needs, undefined);
  assert.equal(job["timeout-minutes"], 5);
});

test("gate needs the job and reads its result", () => {
  assert.ok(needsOf(ci.jobs.gate).includes("slow-core"));
  assert.ok(runOf(ci.jobs.gate.steps.at(-1)).includes("needs.slow-core.result"));
});

test("files are chosen before anything is installed, and nothing is installed or run for a change that affects none", () => {
  const chosenAt = job.steps.findIndex((step) => step.id === "chosen");
  assert.match(runOf(job.steps[chosenAt]), /slow-core\.ts --base HEAD\^1 --choose-only/);
  const later = job.steps.slice(chosenAt + 1);
  assert.ok(later.length > 0);
  for (const step of later) assert.equal(step.if, "steps.chosen.outputs.files", step.name);
  assert.equal(stepRunning("--files")?.env?.FILES, "${{ steps.chosen.outputs.files }}");
});

test("the job installs what `suite` installs", () => {
  assert.ok(installOf(job.steps).includes("pnpm install --frozen-lockfile --ignore-scripts"), "the comparison below would pass on two empty lists");
  assert.deepEqual(installOf(job.steps), installOf(ci.jobs.suite.steps));
});

test("a draft pull request, a merge queue and a push check nothing out and choose nothing", () => {
  assert.equal(job.steps[0].if, "github.event_name != 'pull_request' || github.event.pull_request.draft");
  const onReady = job.steps.filter((step) => step.if === "github.event_name == 'pull_request' && !github.event.pull_request.draft");
  assert.deepEqual(onReady.map((step) => step.id ?? step.uses), ["checkout", "actions/setup-node@v7", "chosen"]);
});
