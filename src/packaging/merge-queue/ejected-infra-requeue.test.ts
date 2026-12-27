import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyCanaryState, machineryFlagOn, STANDARD_MACHINERY_SIGNALS } from "../../org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "../../org-health.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";
import { FLAG_REGISTRY } from "../../flags/machinery-flag.ts";
import { REENQUEUE_INFRA_FLAG } from "../../work-gate/causes/pr-ejected.ts";
import yaml from "yaml";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

const INFRA_ON = withMachineryFlag(emptyCanaryState(), { name: REENQUEUE_INFRA_FLAG, on: true });
const row = (job: string, step: string, line: string) => `${job}\t${step}\t2026-10-16T17:02:05.2013948Z ${line}`;
test("the flag is registered, OFF when absent, and the signal is one the tick records and the canary may watch", () => {
  assert.ok(FLAG_REGISTRY.includes(REENQUEUE_INFRA_FLAG), "`machinery:flag on queue.reenqueueInfra` is accepted, not refused as a flag no module reads");
  assert.equal(REENQUEUE_INFRA_FLAG, "queue.reenqueueInfra");
  assert.equal(machineryFlagOn(emptyCanaryState(), REENQUEUE_INFRA_FLAG), false);
  assert.equal(machineryFlagOn(INFRA_ON, REENQUEUE_INFRA_FLAG), true);
  assert.equal(MACHINERY_SIGNALS.EJECTED_NETWORK_NOT_REQUEUED, "ejected-network-not-requeued");
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes("ejected-network-not-requeued"));
});

test("ci.yml retries every install's fetches, with the count named in the comment, and no job overrides it", () => {
  const text = readFileSync(new URL("../../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const workflow = yaml.parse(text);
  const retries = workflow.env?.npm_config_fetch_retries;
  assert.equal(typeof retries, "number");
  assert.ok(retries > 2, "above npm's default of 2, or it changes nothing");
  assert.match(text, new RegExp(String.raw`RETRIES A FAILED FETCH ${retries} TIMES \(agent-org#1647\)`), "the comment names the same count the setting holds");
  for (const [name, job] of Object.entries<any>(workflow.jobs)) {
    assert.equal(job.env?.npm_config_fetch_retries, undefined, `job ${name} must not override the workflow's count`);
    assert.deepEqual((job.steps ?? []).filter((step: any) => step.env?.npm_config_fetch_retries !== undefined), [], `a step of ${name} must not override it`);
  }
  const installs = Object.values<any>(workflow.jobs).flatMap((job) => job.steps ?? []).filter((step: any) => /\b(npm install|pnpm install|npx pnpm)/.test(String(step.run ?? "")));
  assert.ok(installs.length >= 4, "this must not pass by finding no install step to cover");
});
