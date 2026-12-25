/** What `ci-one-run-per-push.test.ts` and `ci-one-run-per-push.e2e.test.ts` both use. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { BODY_CHECKS_PATH } from "./ticket-mode/body-checks/list.ts";

export const REPO = fileURLToPath(new URL("../", import.meta.url));

export const BODY_CHECKS = `${REPO}${BODY_CHECKS_PATH}`;

export const bodyEditText = readFileSync(`${REPO}.github/workflows/pr-body-edit.yml`, "utf8");

export type Step = { name?: string; run?: string; env?: Record<string, string>; shell?: string };

export type Job = { if?: string; name?: string; needs?: string[] | string; permissions?: Record<string, string>; steps?: Step[]; "timeout-minutes"?: number };

export type Workflow = {
  on: Record<string, { types?: string[] } | null>;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; "cancel-in-progress"?: boolean | string };
  jobs: Record<string, Job>;
};

/**
 * The repair a body edit needs: a `no-release:` line it adds must still turn the `changeset` job green, so this workflow makes the rerun without a second `ci` run.
 */
export const bodyEdit = parse(bodyEditText) as Workflow;

export type JobState = { name: string; conclusion: string; steps?: { name: string; conclusion: string }[] };

export const job = (name: string, conclusion: string, steps: { name: string; conclusion: string }[] = []): JobState => ({ name, conclusion, steps });
