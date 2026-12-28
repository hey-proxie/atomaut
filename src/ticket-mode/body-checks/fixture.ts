// @ts-check
/** module: HEY-369 -- what the tests of the body checks seed a fake code host with: the repository's own list, a run, and the feedback of a head red on its description */
import { readFileSync } from "node:fs";

import type { CiJob, PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { repositoryPathKey } from "../../plugins/fakes/repository/code-host-repository-path.ts";
import { BODY_CHECKS_PATH } from "./list.ts";

/** The run the seeded checks are jobs of. */
export const RUN_ID = 7;

/** The text of this repository's list of body checks. */
export const LIST_TEXT = readFileSync(new URL(`../../../${BODY_CHECKS_PATH}`, import.meta.url), "utf8");

/** A failed job of the run named `name` that ended at `completedAt` (ISO), with the steps of it that failed, `failedSteps`. */
export const failedJob = (name: string, completedAt: string, failedSteps: readonly string[] = []): CiJob => ({ name, status: "completed", conclusion: "failure", queuedAt: null, completedAt, failedSteps });

/** The feedback of a head of `repository` whose checks `names` fail, each a job of the run, its description last edited at `bodyEditedAt`. */
export const redFeedback = (repository: string, names: readonly string[], bodyEditedAt: number | "never"): Partial<PullFeedback> => ({
  failing: names, failures: names.map((name, i) => ({ name, detailsUrl: `https://github.com/${repository}/actions/runs/${RUN_ID}/job/${i + 1}` })), bodyEditedAt,
});

/** Give `host` the list in `repository`'s default branch, and the run of `jobs`, completed. */
export function seedBodyRun(host: ReturnType<typeof createFakeCodeHost>, repository: string, jobs: readonly CiJob[]): void {
  host.repoPaths.answers.set(repositoryPathKey(repository, BODY_CHECKS_PATH), { kind: "file", path: BODY_CHECKS_PATH, repository, ref: null, sha: "s", size: LIST_TEXT.length, text: LIST_TEXT } as never);
  host.ciRuns.runs.set(`${repository}#${RUN_ID}`, { status: "completed", conclusion: "failure", url: "u", name: "ci", jobs: null, jobList: jobs });
}
