/** What `ci-suite-shards.test.ts` and `ci-suite-shards.e2e.test.ts` both use. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

export interface Step { id?: string; name?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> }

export interface Job { needs?: string[] | string; strategy?: { "fail-fast"?: boolean; matrix?: { shard?: unknown } }; steps?: Step[] }

export interface Workflow { jobs: Record<string, Job> }

/** `.github` is copied with the tool into the project's tree by `suite`, so this path resolves both in this repository and there. */
export const CI = parse(readFileSync(fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)), "utf8")) as Workflow;

export const stepsOf = (w: Workflow): Step[] => w.jobs.suite?.steps ?? [];

export const stepNamed = (w: Workflow, prefix: string): Step => stepsOf(w).find((s) => (s.name ?? "").startsWith(prefix)) ?? {};
