/** What `ci-one-run-per-push.test.ts` and `ci-one-run-per-push.e2e.test.ts` both use. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { BODY_CHECKS_PATH } from "../../ticket-mode/body-checks/list.ts";
import type { JobState, StepState, Workflow } from "./ci-one-run-per-push.types.ts";

export const REPO = fileURLToPath(new URL("../../../", import.meta.url));

export const BODY_CHECKS = `${REPO}${BODY_CHECKS_PATH}`;

export const bodyEditText = readFileSync(`${REPO}.github/workflows/pr-body-edit.yml`, "utf8");

/**
 * The repair a body edit needs: a `no-release:` line it adds must still turn the `changeset` job green, so this workflow makes the rerun without a second `ci` run.
 */
export const bodyEdit = parse(bodyEditText) as Workflow;

export const job = (name: string, conclusion: string, steps: StepState[] = []): JobState => ({ name, conclusion, steps });
