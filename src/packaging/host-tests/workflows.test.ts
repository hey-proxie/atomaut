/** HEY-474: the host tests run before a merge and each night, and the runner is prepared with the Vector the installer pins. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { GROUPS } from "../../../scripts/host-tests/groups.ts";
import { present } from "../../lib/present.ts";
import { needsOf, runOf } from "../../lib/workflow-file.test.support.ts";
import type { WorkflowFile } from "../../lib/workflow-file.types.ts";
import { VECTOR_ARCHIVES, VECTOR_VERSION } from "../../monitoring/install-program/vector-release.ts";

const read = (path: string): string => readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");
const ci: WorkflowFile = parse(read(".github/workflows/ci.yml"));
const nightly: WorkflowFile = parse(read(".github/workflows/host-tests.yml"));
const job = ci.jobs["host-tests"];

test("the nightly workflow is on a schedule, can be started by hand, and runs every file of every group", () => {
  assert.deepEqual(nightly.on, { schedule: [{ cron: "17 3 * * *" }], workflow_dispatch: null });
  assert.deepEqual(nightly.jobs["host-tests"].strategy?.matrix.group, Object.keys(GROUPS));
  assert.match(runOf(nightly.jobs["host-tests"].steps.at(-1)), /--all$/);
});

test("gate needs the pull request's job, which is never skipped, and reads its result", () => {
  assert.equal(job.if, undefined);
  assert.deepEqual(job.strategy?.matrix.group, Object.keys(GROUPS));
  assert.ok(needsOf(ci.jobs.gate).includes("host-tests"));
  assert.ok(runOf(ci.jobs.gate.steps.at(-1)).includes("needs.host-tests.result"));
});

test("the job chooses before it installs, and does nothing more when the change reaches no file", () => {
  const chosenAt = job.steps.findIndex((step) => step.id === "chosen");
  assert.match(runOf(job.steps[chosenAt]), /--base HEAD\^1 --choose-only/);
  const later = job.steps.slice(chosenAt + 1);
  for (const step of later) assert.equal(step.if, "steps.chosen.outputs.files", step.name);
});

test("the runner gets the Vector version and archive the installer pins", () => {
  const script = read("scripts/host-tests/prepare-runner.sh");
  const { sha256, target } = present(VECTOR_ARCHIVES.x64, "the pinned Vector archive for x64");
  for (const pinned of [`version=${VECTOR_VERSION}\n`, `sha256=${sha256}\n`, `vector-$version-${target}.tar.gz`]) assert.ok(script.includes(pinned), pinned);
});

test("both workflows start the tests in a scope of the user manager, where a run's processes are and where one can make a scope beside its own", () => {
  for (const steps of [job.steps, nightly.jobs["host-tests"].steps]) assert.match(runOf(steps.at(-1)), /^systemd-run --user --scope --quiet -- node scripts\/host-tests\/host-tests\.ts /);
});
