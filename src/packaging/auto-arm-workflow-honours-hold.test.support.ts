/** What `auto-arm-workflow-honours-hold.test.ts` and `auto-arm-workflow-honours-hold.e2e.test.ts` both use. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { fileURLToPath } from "node:url";

/** The workflow under test, found from this file and not the working directory, because HOME_CHECKOUT refuses anything outside a declared project. */
export const WORKFLOW = fileURLToPath(new URL("../../.github/workflows/auto-arm.yml", import.meta.url));

export type Step = { name?: string, env?: Record<string, string>, run?: string };

export function armStep(): Step {
  const doc = parseYaml(readFileSync(WORKFLOW, "utf8")) as { jobs: Record<string, { steps: Step[] }> };
  const step = (doc.jobs["arm-approved"]?.steps ?? []).find((s) => (s.run ?? "").includes("gh pr merge"));
  assert.ok(step, "arm-approved must still have a step that runs `gh pr merge`");
  return step;
}
