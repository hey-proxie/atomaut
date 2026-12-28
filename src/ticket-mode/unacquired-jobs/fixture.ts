/** module: the runs the tests of HEY-394 seed: a Mac job no runner took, and the `gate` behind it, after job 159892410254 of a11ign/announcement-emulator run 51566187083 */
import type { CiJob, CiRun, PullFeedback } from "../../plugins/contracts/code-host.ts";

/** When the unacquired job ended. */
export const ENDED = Date.parse("2026-12-25T04:00:00.000Z");
export const MINUTE = 60_000;
export const HEAD = "a".repeat(40);
export const RUN_ID = 51_566_187_083;

const iso = (ms: number): string => new Date(ms).toISOString();

export const jobAddress = (repository: string, job: number, runId = RUN_ID): string => `https://github.com/${repository}/actions/runs/${runId}/job/${job}`;

export const macJob = (repository: string, over: Partial<CiJob> = {}): CiJob => ({
  name: "demo (macos)", status: "completed", conclusion: "cancelled", queuedAt: null, completedAt: iso(ENDED), failedSteps: [], notAcquired: true, createdAt: iso(ENDED - 20 * MINUTE),
  labels: ["macos-latest"], detailsUrl: jobAddress(repository, 1), ...over,
});

export const gateJob = (repository: string, over: Partial<CiJob> = {}): CiJob => ({
  name: "gate", status: "completed", conclusion: "failure", queuedAt: null, completedAt: iso(ENDED + MINUTE), failedSteps: ["check"], notAcquired: false, createdAt: iso(ENDED),
  labels: ["ubuntu-latest"], detailsUrl: jobAddress(repository, 2), ...over,
});

export const ranTests = (repository: string): CiJob => gateJob(repository, { name: "tests", createdAt: iso(ENDED - 20 * MINUTE), detailsUrl: jobAddress(repository, 3) });

/** A completed run of the jobs `jobList`, with `over` laid on it. */
export const ciRun = (jobList: readonly CiJob[], over: Partial<CiRun> = {}): CiRun =>
  ({ status: "completed", conclusion: "failure", url: "https://github.com/x/y/actions/runs/1", name: "ci", jobs: null, attempt: 1, headSha: HEAD, jobList, ...over });

/** The feedback of a pull request of `repository` whose Mac job was not taken, so its `gate` is red. */
export const redFeedback = (repository: string): Partial<PullFeedback> => ({
  failing: ["gate"], failures: [{ name: "gate", detailsUrl: jobAddress(repository, 2) }], cancelled: [{ name: "demo (macos)", detailsUrl: jobAddress(repository, 1) }],
  cancelledRequired: [], pendingRequired: ["demo (macos)"],
});
