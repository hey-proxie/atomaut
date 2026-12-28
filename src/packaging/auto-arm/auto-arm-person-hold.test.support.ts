/** What `auto-arm-person-hold.test.ts` and `auto-arm-person-hold.e2e.test.ts` both use. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parse as parseYaml } from "yaml";

import type { ArmWorkflow, Step } from "./auto-arm-person-hold.test.support.types.ts";

export const WORKFLOW = fileURLToPath(new URL("../../../.github/workflows/auto-arm.yml", import.meta.url));

export function armStep(): Step {
  const document = parseYaml(readFileSync(WORKFLOW, "utf8")) as ArmWorkflow;
  const step = (document.jobs["arm-approved"]?.steps ?? []).find((each) => (each.run ?? "").includes("--auto"));
  assert.ok(step, "arm-approved must still have the step that arms");
  return step;
}
