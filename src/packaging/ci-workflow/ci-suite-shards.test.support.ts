/** What `ci-suite-shards.test.ts` and `ci-suite-shards.e2e.test.ts` both use. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import type { Step, Workflow } from "./ci-suite-shards.types.ts";

const CI_PATH = fileURLToPath(new URL("../../../.github/workflows/ci.yml", import.meta.url));

/** `.github` is copied with the tool into the project's tree by `suite`, so this path resolves both in this repository and there. */
export const CI = parse(readFileSync(CI_PATH, "utf8")) as Workflow;

export const stepsOf = (w: Workflow): Step[] => w.jobs.suite?.steps ?? [];

export const stepNamed = (w: Workflow, prefix: string): Step => stepsOf(w).find((s) => (s.name ?? "").startsWith(prefix)) ?? {};
