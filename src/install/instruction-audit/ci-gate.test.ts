/** HEY-639: a command is a gate only when a failure of it can reach a pull request's required check. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { gateFinding } from "./ci-gate.ts";
import type { Job, Step, Workflow, WorkflowParts } from "./ci-gate.types.ts";

const GATE: Job = { needs: ["lint"], if: "always()", steps: [{ run: 'test "${{ needs.lint.result }}" = success' }] };

const workflowOf = (lint: Job, { on = ["pull_request"], gate = GATE }: WorkflowParts = {}): Workflow => ({ on, jobs: { lint, gate } });

const stateOf = (workflow: Workflow): string => {
  const finding = gateFinding(workflow, { workflow: "ci.yml", job: "gate" }, { job: "lint", command: "pnpm run lint" });
  return finding.state === "blocks" && finding.limit !== undefined ? "in part" : finding.state;
};

const running = (run: string, step: Step = {}): Workflow => workflowOf({ steps: [{ ...step, run }] });

test("HEY-639: the command blocks when its own exit code ends the line", () => {
  for (const run of ["pnpm run lint", "CI=1 pnpm run lint -- --x 2>&1", "set -euo pipefail\n  pnpm run lint &> log", "pnpm run lint \\\n  --x"]) assert.equal(stateOf(running(run)), "blocks", run);
});

test("HEY-639: a failure that is swallowed, piped away or followed by another command is advice", () => {
  for (const run of ["pnpm run lint || true", "pnpm run lint || echo x", "pnpm run lint; true", "pnpm run lint | tee log", "pnpm run lint &", "set +e\npnpm run lint", "pnpm run lint \\\n  || true"]) {
    assert.equal(stateOf(running(run)), "advises", run);
  }
  assert.equal(stateOf(running("pnpm run lint", { "continue-on-error": "${{ true }}" })), "advises");
  assert.equal(stateOf(workflowOf({ steps: [{ run: "pnpm run lint --list" }, { run: "pnpm run lint || true" }] })), "advises");
});

test("HEY-639: a command only mentioned is not run", () => {
  for (const run of ["# pnpm run lint", "echo 'pnpm run lint'", "pnpm run lint:types"]) assert.equal(stateOf(running(run)), "unverified", run);
});

test("HEY-639: a required job that a failed need skips, or that never looks, is no gate", () => {
  const lint = { steps: [{ run: "pnpm run lint" }] };
  assert.equal(stateOf(workflowOf(lint, { gate: { needs: ["lint"] } })), "advises");
  assert.equal(stateOf(workflowOf(lint, { gate: { needs: ["lint"], if: "always() && !cancelled()" } })), "advises");
});

test("HEY-639: a workflow or a condition that keeps the command off pull requests is no gate, and another condition holds in part", () => {
  const lint = { steps: [{ run: "pnpm run lint" }] };
  assert.equal(stateOf(workflowOf(lint, { on: ["push"] })), "advises");
  assert.equal(stateOf(workflowOf(lint, { on: { pull_request: {} } })), "blocks");
  assert.equal(stateOf(running("pnpm run lint", { if: false })), "advises");
  assert.equal(stateOf(workflowOf({ ...lint, if: "github.event_name == 'push'" })), "advises");
  assert.equal(stateOf(running("pnpm run lint", { if: "github.event_name == 'pull_request'" })), "in part");
});
