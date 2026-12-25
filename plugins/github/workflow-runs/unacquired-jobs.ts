/**
 * The facts that tell a job GitHub never gave a machine (contract 5.5, HEY-394): it ended `cancelled` or `failure`, ran no step, and carries GitHub's "not acquired by Runner" annotation.
 *
 * Only a run holding a job that ended so with no step is read further: that job's annotations, and, when one is unacquired, the run's job list once, for when each job was created and the labels it asked for. An ended job never changes,
 * so its annotations answer is kept in memory by job id. A job whose facts cannot be read is left without `notAcquired`: "the host does not say", never false.
 */
import type { CiJob } from "../../../src/plugins/contracts/code-host.ts";
import type { AsyncGh } from "../index.types.ts";

/** GitHub's annotation on a job no runner took: "The job was not acquired by Runner of type hosted even after multiple attempts". */
const NOT_ACQUIRED = /was not acquired by Runner of type\b/i;

/** The ways such a job ends. */
const ENDED_UNSTARTED: readonly string[] = ["cancelled", "failure"];

/** The most answers kept: past it the memory starts again. */
const KEPT_ANSWERS = 2000;

/** The annotations answers already read, by the `gh` they were read with and then by repository and job. */
const ANSWERS = new WeakMap<AsyncGh, Map<string, boolean>>();

/** The job lists already read, by the `gh` they were read with and then by repository, run and the jobs' ids, which are new for each attempt. */
const CREATED = new WeakMap<AsyncGh, Map<string, ReadonlyMap<number, Created>>>();

/** A job as `gh run view --json jobs` lists it, as far as this reads it. */
export type ListedJob = Readonly<{ databaseId?: unknown; steps?: unknown }> | null;

/** What a job was created with: when, and the labels it asked a runner to have. */
type Created = Readonly<{ createdAt: string | null; labels: readonly string[] }>;

/** The run whose jobs are read: its repository, id and the jobs as listed. */
export type UnstartedAsk = Readonly<{ repository: string; runId: number; listed: readonly ListedJob[] }>;

/**
 * `jobs`, the parsed form of `ask.listed` in the same order, with `notAcquired` on each job that ended cancelled or failed, and `createdAt` and `labels` on each job when one is unacquired.
 * @param jobs the run's jobs as parsed
 * @param ask the run and its jobs as listed
 * @param gh the plugin's async `gh`
 */
export async function withUnacquiredFacts(jobs: readonly CiJob[], ask: UnstartedAsk, gh: AsyncGh): Promise<readonly CiJob[]> {
  const said = await Promise.all(jobs.map((job, index) => notAcquiredOf(job, ask.listed[index] ?? null, (jobId) => annotated(gh, ask.repository, jobId))));
  const marked = jobs.map((job, index) => (said[index] === undefined ? job : { ...job, notAcquired: said[index] }));
  return said.includes(true) ? withCreated(marked, ask, gh) : marked;
}

/** Whether `job`, listed as `listed`, is unacquired, as `read` answers of its annotations: undefined for a job that did not end cancelled or failed, or when it cannot be told. A job any step of which is listed is not one. */
async function notAcquiredOf(job: CiJob, listed: ListedJob, read: (jobId: number) => Promise<boolean | undefined>): Promise<boolean | undefined> {
  if (job.status !== "completed" || !ENDED_UNSTARTED.includes(job.conclusion ?? "") || !Array.isArray(listed?.steps)) return undefined;
  if (listed.steps.length > 0) return false;
  return Number.isInteger(listed.databaseId) ? read(listed.databaseId as number) : undefined;
}

/** {@link readAnnotation} of job `jobId` of `repository` with `gh`, read once. */
async function annotated(gh: AsyncGh, repository: string, jobId: number): Promise<boolean | undefined> {
  const key = `${repository}/${jobId}`;
  const kept = ANSWERS.get(gh)?.get(key);
  if (kept !== undefined) return kept;
  const answer = await readAnnotation(gh, repository, jobId);
  if (answer !== undefined) keep(gh, { key, answer });
  return answer;
}

/** Keep the `answer` read with `gh` under `key`. */
function keep(gh: AsyncGh, { key, answer }: Readonly<{ key: string; answer: boolean }>): void {
  const answers = ANSWERS.get(gh) ?? new Map<string, boolean>();
  if (answers.size >= KEPT_ANSWERS) answers.clear();
  ANSWERS.set(gh, answers.set(key, answer));
}

/** Whether the annotations of job `jobId` of `repository`, read with `gh`, say no runner took it, or undefined when they cannot be read. */
async function readAnnotation(gh: AsyncGh, repository: string, jobId: number): Promise<boolean | undefined> {
  try {
    return saysNotAcquired(await gh(["api", `repos/${repository}/check-runs/${jobId}/annotations`]));
  } catch {
    return undefined;
  }
}

/** Whether the annotations in `text` hold GitHub's words, or undefined when `text` is not a list of them. */
function saysNotAcquired(text: string): boolean | undefined {
  const annotations: unknown = JSON.parse(text);
  return Array.isArray(annotations) ? annotations.some((each) => NOT_ACQUIRED.test(String(each?.message ?? ""))) : undefined;
}

/** `jobs` with when each was created and its labels, from the job list of the run `ask` names, read with `gh`. When that cannot be read, no job is said to be unacquired, since what came after it cannot be told. */
async function withCreated(jobs: readonly CiJob[], ask: UnstartedAsk, gh: AsyncGh): Promise<readonly CiJob[]> {
  const created = await readCreated(gh, ask);
  if (created === null) return jobs.map(unsaid);
  return jobs.map((job, index) => ({ ...job, ...created.get(Number(ask.listed[index]?.databaseId)) }));
}

const unsaid = ({ notAcquired, ...job }: CiJob): CiJob => (notAcquired === false ? { ...job, notAcquired } : job);

/** When each job of the latest attempt of the run of `ask` was created and what labels it asked for, by job id, read with `gh` once for the jobs `repository`, `runId` and `listed` name, or null when the list cannot be read. */
async function readCreated(gh: AsyncGh, ask: UnstartedAsk): Promise<ReadonlyMap<number, Created> | null> {
  const key = `${ask.repository}#${ask.runId} ${ask.listed.map((job) => job?.databaseId).join(",")}`;
  return CREATED.get(gh)?.get(key) ?? await askCreated(gh, ask, key);
}

/** {@link readCreated} from the host: the list of run `runId` of `repository`, asked with `gh` and kept under `key`, or null when it cannot be read. */
async function askCreated(gh: AsyncGh, { repository, runId }: UnstartedAsk, key: string): Promise<ReadonlyMap<number, Created> | null> {
  try {
    return keepCreated(gh, { key, created: createdIn(await gh(["api", `repos/${repository}/actions/runs/${runId}/jobs?filter=latest&per_page=100`])) });
  } catch {
    return null;
  }
}

/** Keep the job list `created`, read with `gh`, under `key`, and answer it. */
function keepCreated(gh: AsyncGh, { key, created }: Readonly<{ key: string; created: ReadonlyMap<number, Created> }>): ReadonlyMap<number, Created> {
  const lists = CREATED.get(gh) ?? new Map<string, ReadonlyMap<number, Created>>();
  if (lists.size >= KEPT_ANSWERS) lists.clear();
  CREATED.set(gh, lists.set(key, created));
  return created;
}

/** The job list in `text`, by job id. THROWS for text that is none. */
function createdIn(text: string): ReadonlyMap<number, Created> {
  const { jobs } = JSON.parse(text);
  return new Map(jobs.map((job: { id: number; created_at?: unknown; labels?: unknown }) => [job.id, createdOf(job)]));
}

const createdOf = ({ created_at: created, labels }: { created_at?: unknown; labels?: unknown }): Created =>
  ({ createdAt: typeof created === "string" ? created : null, labels: Array.isArray(labels) ? labels.map(String) : [] });
