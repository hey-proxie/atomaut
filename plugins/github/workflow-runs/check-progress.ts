/**
 * module: how far a running job has got (HEY-548, code host contract 5.15) -- the steps GitHub lists while the job runs, which the board reads before it stops a check that is over its time
 *
 * ONE CALL. A job's log is not served until the job ends and its check run says nothing meanwhile, so its steps are the one signal GitHub gives of a running job.
 */
import type { CheckProgress } from "../../../src/plugins/contracts/code-host.ts";
import { jobOfDetails } from "../checks/check-runs.ts";
import type { AsyncGh } from "../index.types.ts";
import type { Step } from "./check-progress.types.ts";

/**
 * When the newest step of the job at `detailsUrl` that was not skipped ended, and the step in progress, read through `gh`, or null for "could not ask": an address that names no job, a refused read and an answer of another shape.
 */
export async function readCheckProgress(detailsUrl: string, gh: AsyncGh): Promise<CheckProgress | null> {
  const job = jobOfDetails(detailsUrl);
  try {
    if (job === null) return null;
    return progressIn(await gh(["api", `repos/${job.repo}/actions/jobs/${job.jobId}`]));
  } catch {
    return null;
  }
}

/** The progress in the job GitHub printed as `text`, or null for one that lists no steps. THROWS for text that is not JSON. PURE. */
function progressIn(text: string): CheckProgress | null {
  const { steps } = JSON.parse(text);
  return Array.isArray(steps) ? progressOf(steps) : null;
}

/** What the `steps` of a job say of its progress. A skipped step ends without the job having done anything. PURE. */
function progressOf(steps: readonly Step[]): CheckProgress {
  const ends = steps.filter((step) => step.status === "completed" && step.conclusion !== "skipped")
    .map((step) => Date.parse(String(step.completed_at)))
    .filter((at) => Number.isFinite(at));
  const current = steps.find((step) => step.status === "in_progress")?.name;
  return { finishedAt: ends.length === 0 ? null : Math.max(...ends), step: typeof current === "string" ? current : null };
}
