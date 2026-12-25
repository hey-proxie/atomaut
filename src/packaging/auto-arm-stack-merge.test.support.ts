/** What `auto-arm-stack-merge.test.ts` and `auto-arm-stack-merge.e2e.test.ts` both use. */
import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { fileURLToPath } from "node:url";

export const WORKFLOW = fileURLToPath(new URL("../../.github/workflows/auto-arm.yml", import.meta.url));

export type Step = { name?: string, id?: string, if?: string, env?: Record<string, string>, run?: string };

export const jobs = (): Record<string, { steps: Step[] }> => (parseYaml(readFileSync(WORKFLOW, "utf8")) as { jobs: Record<string, { steps: Step[] }> }).jobs;
