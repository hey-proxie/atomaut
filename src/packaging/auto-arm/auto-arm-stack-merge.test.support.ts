/** What `auto-arm-stack-merge.test.ts` and `auto-arm-stack-merge.e2e.test.ts` both use. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parse as parseYaml } from "yaml";

import type { ArmJob, ArmWorkflow } from "./auto-arm-stack-merge.test.support.types.ts";

export const WORKFLOW = fileURLToPath(new URL("../../../.github/workflows/auto-arm.yml", import.meta.url));

export const jobs = (): Record<string, ArmJob> => (parseYaml(readFileSync(WORKFLOW, "utf8")) as ArmWorkflow).jobs;
