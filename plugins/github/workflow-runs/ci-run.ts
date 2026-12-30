import type { CiJob, CiRun, RunArtifact } from "../../../src/plugins/contracts/code-host.ts";
import type { AsyncGh, Gh } from "../index.types.ts";
import { presentFields } from "../present-fields.ts";
import type { ListedArtifact, ListedArtifactEntry, ListedCiJob, ListedJobSteps, RunAddress, RunArtifactsAsk } from "./ci-run.types.ts";
import { withUnacquiredFacts } from "./unacquired-jobs.ts";
import type { ListedJob } from "./unacquired-jobs.types.ts";

/** The fields asked of `gh run view`. */
export const CI_RUN_FIELDS = "status,conclusion,url,name,jobs,attempt,startedAt,headSha";

/** The statuses GitHub reports for a run that has not started: all are read as `queued`, the board's one word for "not running yet". A status this does not know is not guessed at. */
const NOT_STARTED: ReadonlySet<string> = new Set(["queued", "requested", "waiting", "pending"]);

/** The `gh` arguments that read run `runId` of `repository`. */
const runArguments = (repository: string, runId: number): string[] => ["run", "view", String(runId), "--repo", repository, "--json", CI_RUN_FIELDS];

/**
 * Run `runId` of `repository` (`owner/name`), or null for "could not ask". GitHub reports an empty `conclusion` for a run that has not finished, which is read as none; a run that has completed with none is not a run this can judge, and is null.
 * Calls go through the plugin's own `gh`, so this stays the one place a call to GitHub is made on ticket mode's behalf. A refused call is "could not ask", and the board asks again on its next poll.
 * @param repository the repository as `owner/name`
 * @param runId the run's number
 * @param gh the plugin's `gh`
 */
export function readCiRun(repository: string, runId: number, gh: Gh): CiRun | null {
  try {
    return runIn(gh(runArguments(repository, runId)));
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The run in the text `gh` printed, or null for one this cannot judge: a status it does not know, no address or name, and a conclusion that does not agree with the status.
 * @param text what `gh` printed
 */
function runIn(text: string): CiRun | null {
  const answer = JSON.parse(text);
  const { status, conclusion, url, name } = answer;
  const known = NOT_STARTED.has(status) ? "queued" : status;
  if (typeof url !== "string" || typeof name !== "string" || !["queued", "in_progress", "completed"].includes(known)) return null;
  const concluded = typeof conclusion === "string" && conclusion !== "" ? conclusion : null;
  if ((known === "completed") !== (concluded !== null)) return null;
  const attempt = Number.isSafeInteger(answer.attempt) ? { attempt: answer.attempt, ...presentFields<Pick<CiRun, "startedAt">>({ startedAt: timeOf(answer.startedAt) }) } : {};
  const listedJobs = Array.isArray(answer.jobs) ? { jobList: answer.jobs.map(jobOf) } : {};
  const headSha = typeof answer.headSha === "string" && answer.headSha !== "" ? { headSha: answer.headSha } : {};
  return { status: known, conclusion: concluded, url, name, jobs: jobsOf(answer.jobs), ...attempt, ...listedJobs, ...headSha };
}

/**
 * A time `gh` printed, or null for none: it prints the year 1 for a time GitHub does not give.
 * @param value what `gh` printed
 * @returns the time
 */
const timeOf = (value: unknown): string | null => (typeof value === "string" && Date.parse(value) > 0 ? value : null);

/**
 * A job `gh` lists. A status that is not queued, running or completed (`waiting`, `pending`, `requested`) is a job held by something, not one wanting a runner.
 * @param job the listed job
 * @returns the job
 */
function jobOf(job: ListedCiJob | null): CiJob {
  const status = job?.status === "queued" || job?.status === "in_progress" || job?.status === "completed" ? job.status : "waiting";
  const conclusion = typeof job?.conclusion === "string" && job.conclusion !== "" ? job.conclusion : null;
  const completed = presentFields<Pick<CiJob, "completedAt">>({ completedAt: timeOf(job?.completedAt) });
  return { name: String(job?.name ?? ""), status, conclusion, queuedAt: timeOf(job?.startedAt), ...completed, ...listedOf(job) };
}

/**
 * The names of a job's failed steps and the address of its page, each left out when the job is listed with none.
 * @param job the listed job
 */
const listedOf = (job: ListedJobSteps | null): Pick<CiJob, "failedSteps" | "detailsUrl"> =>
  ({ ...failedStepsOf(job?.steps), ...(typeof job?.url === "string" && { detailsUrl: job.url }) });

/**
 * The names of a job's steps that failed, or nothing for a job that lists no steps.
 * @param steps the job's `steps` field, as it was parsed
 * @returns the field to lay on the job
 */
function failedStepsOf(steps: unknown): Pick<CiJob, "failedSteps"> {
  if (!Array.isArray(steps)) return {};
  return { failedSteps: steps.filter((step) => step?.conclusion === "failure").map((step) => String(step?.name ?? "")) };
}

/** The most artifacts of one name the listing answers: a run has one of a name for each attempt that uploaded it. */
const ARTIFACTS_PER_PAGE = 100;

/**
 * Every artifact named `name` of run `runId` of `repository`, or null for "could not ask", and the board then asks again on its next poll: a refused `gh`, an answer that does not parse, and a list cut short at the page.
 * @param ask the repository, the run and the name
 * @param gh the plugin's `gh`
 * @returns the artifacts, or null
 */
export async function readRunArtifactsAsync(ask: RunArtifactsAsk, gh: AsyncGh): Promise<readonly RunArtifact[] | null> {
  const path = `repos/${ask.repository}/actions/runs/${ask.runId}/artifacts?name=${encodeURIComponent(ask.name)}&per_page=${ARTIFACTS_PER_PAGE}`;
  try {
    return artifactsIn(await gh(["api", path]));
  } catch {
    return null;
  }
}

/**
 * The artifacts in the text `gh` printed, or null for a listing this cannot trust whole.
 * @param text what `gh` printed
 * @returns the artifacts, or null
 */
function artifactsIn(text: string): readonly RunArtifact[] | null {
  const { artifacts, total_count: total } = JSON.parse(text);
  const whole = Array.isArray(artifacts) && total <= artifacts.length && artifacts.every(isListedArtifact);
  return whole ? artifacts.map((artifact) => ({ createdAt: artifact.created_at, expired: artifact.expired })) : null;
}

/**
 * Whether an entry of the listing says when it was created and whether it has expired.
 * @param artifact the listed entry
 * @returns whether it can be read
 */
const isListedArtifact = (artifact: ListedArtifactEntry | null): artifact is ListedArtifact =>
  timeOf(artifact?.created_at) !== null && typeof artifact?.expired === "boolean";

/**
 * The jobs a run lists, counted: those that have completed of all of them. Null when the answer lists none yet.
 * @param jobs the `jobs` field of the answer, as it was parsed
 */
function jobsOf(jobs: unknown): CiRun["jobs"] {
  if (!Array.isArray(jobs) || jobs.length === 0) return null;
  return { done: jobs.filter((job) => job?.status === "completed").length, total: jobs.length };
}

/**
 * {@link readCiRun} without holding the process still, with what tells a job no runner took (contract 5.5, `unacquired-jobs.ts`).
 * A refused call is "could not ask", and the board asks again on its next poll.
 * @param repository the repository as `owner/name`
 * @param runId the run's number
 * @param gh the plugin's async `gh`
 */
export async function readCiRunAsync(repository: string, runId: number, gh: AsyncGh): Promise<CiRun | null> {
  try {
    return await withFacts({ repository, runId }, await gh(runArguments(repository, runId)), gh);
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The run in `text`, as {@link runIn} reads it, its jobs with what tells an unacquired one.
 * @param at the run's repository and id
 * @param text what `gh` printed
 * @param gh the plugin's async `gh`
 */
async function withFacts(at: RunAddress, text: string, gh: AsyncGh): Promise<CiRun | null> {
  const run = runIn(text);
  if (run?.jobList === undefined) return run;
  const listed = JSON.parse(text).jobs as readonly (ListedJob | null)[];
  return { ...run, jobList: await withUnacquiredFacts(run.jobList, { ...at, listed }, gh) };
}
