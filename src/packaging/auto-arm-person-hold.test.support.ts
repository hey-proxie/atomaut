/** What `auto-arm-person-hold.test.ts` and `auto-arm-person-hold.e2e.test.ts` both use. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

export const WORKFLOW = fileURLToPath(new URL("../../.github/workflows/auto-arm.yml", import.meta.url));

export type Step = { env?: Record<string, string>; run?: string };

export function armStep(): Step {
  const doc = parseYaml(readFileSync(WORKFLOW, "utf8")) as { jobs: Record<string, { steps: Step[] }> };
  const step = (doc.jobs["arm-approved"]?.steps ?? []).find((each) => (each.run ?? "").includes("--auto"));
  assert.ok(step, "arm-approved must still have the step that arms");
  return step;
}
