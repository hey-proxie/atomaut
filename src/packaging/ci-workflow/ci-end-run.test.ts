/**
 * HEY-680: a pull request's `ci` run ends at its first failure, and no other run is ended. The toolchain's `workflow-check`, a step of `typecheck`, holds how each end job and `gate` are set up;
 * these hold what only this repository's files can break. Each check is also run on a copy with what it checks broken.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

import { present } from "../../lib/present.ts";
import { parseBodyChecks } from "../../ticket-mode/body-checks/list.ts";
import type { EndRunJob, EndRunWorkflow } from "./ci-end-run.types.ts";
import { BODY_CHECKS, REPO } from "./ci-one-run-per-push.test.support.ts";

const ci = parse(readFileSync(`${REPO}.github/workflows/ci.yml`, "utf8")) as EndRunWorkflow;

const worked = (workflow: EndRunWorkflow): string[] => Object.keys(workflow.jobs).filter((id) => id !== "gate" && !id.startsWith("end-"));

/** The jobs of `workflow` whose end job is missing or could end a run other than a pull request's, a merge queue's included. */
function endingProblems(workflow: EndRunWorkflow): string[] {
  return worked(workflow).filter((id) => {
    const condition = workflow.jobs[`end-${id}`]?.if;
    return condition !== `\${{ github.event_name == 'pull_request' && !cancelled() && (needs.${id}.result == 'failure' || needs.${id}.result == 'cancelled') }}`;
  });
}

const compareCodeUnits = (left: string, right: string): number => (left < right ? -1 : Number(left > right));

const needsOfGate = (): string[] => present(ci.jobs.gate.needs, "the needs of gate") as string[];

/** Whether a step of `job` runs the toolchain's workflow check. */
const hasWorkflowCheck = (job: EndRunJob): boolean => (job.steps ?? []).some(({ run }) => run === "node node_modules/@hey-proxie/toolchain/dist/workflow-check.mjs");

test("every job has an end job that ends a pull request's run only, never one in the merge queue", () => {
  assert.ok(worked(ci).length > 1, "no job was read");
  assert.deepEqual(endingProblems(ci), []);
});

test("an end job that is missing, or that would end a merge queue's run, is named", () => {
  const copy = structuredClone(ci);
  delete copy.jobs["end-lint"];
  copy.jobs["end-ui"].if = copy.jobs["end-ui"].if?.replace("github.event_name == 'pull_request'", () => "github.event_name != 'push'");
  assert.deepEqual(endingProblems(copy), ["lint", "ui"]);
});

test("gate needs every end job, so it judges a run after it was ended", () => {
  assert.deepEqual(worked(ci).filter((id) => !needsOfGate().includes(`end-${id}`)), []);
});

test("the body checks' followers hold gate and every end job, so a run a body check ended still reads as the description's to mend", () => {
  const { follows } = present(parseBodyChecks(readFileSync(BODY_CHECKS, "utf8")), "the body check list");
  assert.deepEqual(follows.toSorted(compareCodeUnits), ["gate", ...worked(ci).map((id) => `end-${id}`)].toSorted(compareCodeUnits));
});

test("the workflow check is a step of typecheck, which gate needs and reads", () => {
  assert.ok(hasWorkflowCheck(ci.jobs.typecheck));
  assert.ok(needsOfGate().includes("typecheck"));
  assert.ok((ci.jobs.gate.steps ?? []).some(({ run }) => run?.includes("${{ needs.typecheck.result }}")));
  const without = { ...ci.jobs.typecheck, steps: ci.jobs.typecheck.steps?.filter(({ run }) => !run?.includes("workflow-check")) };
  assert.equal(hasWorkflowCheck(without), false);
});
