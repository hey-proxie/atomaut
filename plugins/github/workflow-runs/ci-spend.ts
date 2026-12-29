import type { BranchCiRun } from "../../../src/plugins/contracts/code-host.ts";
import type { AsyncGh } from "../index.types.ts";
import type { BranchCiReads, JobSource, ListedJobAnswer, ListedRunAnswer, PageItems, PageItemsOf, PageRequest, PageStep, RunWithoutJobs } from "./ci-spend.types.ts";

/** The runs or jobs GitHub is asked for in one page: its largest. */
const PAGE_SIZE = 100;

/** The most pages read of the runs of a branch, and of the jobs of a run. A list that goes on past them is cut short, so it is no reading. */
export const MAX_PAGES = 5;

/** The statuses GitHub reports for a run that has not started: all are read as `queued`, as `readCiRun` reads them. */
const NOT_STARTED: ReadonlySet<string | undefined> = new Set(["queued", "requested", "waiting", "pending"]);

/**
 * Whether a job's time is one the board can read: a time, or one that is not set yet.
 * @param value the time as the job's answer gives it
 */
const isTimeOrUnset = (value: unknown): boolean => value === null || value === undefined || isTime(value);

/** Whether `labels` is a list of runner labels. */
const areLabels = (labels: unknown): labels is string[] => Array.isArray(labels) && labels.every((label) => typeof label === "string");

/** Whether `value` is a string that reads as a time. */
const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

/**
 * The workflow runs of `repository` (`owner/name`) on `branch`, newest first, each with its jobs, or null for "could not ask". Only runs whose `head_branch` is `branch` are kept: the query's filter also matches a fork's branch of that name.
 * A run in `settled` whose attempt is not newer than the one held is answered with no jobs, and its jobs are not asked for.
 * A refused call, an answer that does not parse and a list cut short at the page cap are all null, never "no runs"; so is a branch the host will not say anything of, which the board asks again on its next sweep.
 * This file is the one place that calls GitHub on ticket mode's behalf.
 * @param repository the repository as `owner/name`
 * @param branch the branch whose runs are listed
 * @param options the reads the runs' jobs are asked through, each named below
 * @param options.settled the runs whose jobs are not asked for, each with the attempt held
 * @param options.run the async runner the calls go through
 */
export async function readBranchCi(repository: string, branch: string, options: BranchCiReads): Promise<readonly BranchCiRun[] | null> {
  try {
    const listed = await readBranchRuns(repository, branch, options.run);
    return listed === null ? null : await attachJobs(listed, { repository, settled: options.settled, gh: options.run });
  } catch (error) {
    void error;
    return null;
  }
}

/** The runs `gh` lists of `branch` in `repository`, only those whose `head_branch` is `branch`, or null when the list could not be read. */
async function readBranchRuns(repository: string, branch: string, gh: AsyncGh): Promise<ListedRunAnswer[] | null> {
  const listed = await readPages<ListedRunAnswer>(gh, `repos/${repository}/actions/runs?branch=${encodeURIComponent(branch)}`, (page) => ({ items: page?.workflow_runs, total: page?.total_count }));
  return listed === null ? null : listed.filter((run) => run?.head_branch === branch);
}

/** The `listed` runs, each with its jobs from `source`, or null at the first run that is unknown or whose jobs could not be read: the runs after it are not asked about. */
async function attachJobs(listed: ListedRunAnswer[], source: JobSource): Promise<BranchCiRun[] | null> {
  const runs: BranchCiRun[] = [];
  for (const each of listed) if (!(await addRunWithJobs(runs, each, source))) return null;
  return runs;
}

/** Adds the run `each` to `runs` with the jobs `gh` reads of its `repository` (none for a run in `settled` at an attempt no newer than the one held), and says whether it could: false for a run whose shape is unknown or whose jobs could not be read. */
async function addRunWithJobs(runs: BranchCiRun[], each: ListedRunAnswer, { repository, settled, gh }: JobSource): Promise<boolean> {
  const run = runOf(each);
  if (run === null) return false;
  const held = settled.get(run.id);
  const jobs = held !== undefined && run.attempt <= held ? [] : await jobsOfRun(repository, run.id, gh);
  if (jobs === null) return false;
  runs.push({ ...run, jobs });
  return true;
}

/** Whether `status` is one of the three a run is read as. */
const isRunStatus = (status: string | undefined): status is RunWithoutJobs["status"] => ["queued", "in_progress", "completed"].includes(status ?? "");

/**
 * One run of the list, without its jobs (its `run_attempt` as `attempt`, 1 when the list gives none), or null for a run whose shape this does not know, a `run_attempt` that is no positive integer included.
 * @param run the run as the list gives it
 */
function runOf(run: ListedRunAnswer): RunWithoutJobs | null {
  const status = NOT_STARTED.has(run?.status) ? "queued" : run?.status;
  const isKnown = typeof run?.id === "number" && typeof run?.head_sha === "string" && isTime(run?.created_at);
  const attempt = run?.run_attempt === undefined ? 1 : run.run_attempt;
  const isAttemptKnown = Number.isSafeInteger(attempt) && attempt >= 1;
  return isKnown && isAttemptKnown && isRunStatus(status) ? { id: run.id, headSha: run.head_sha, createdAt: run.created_at, status, attempt } : null;
}

/**
 * Every item of a paged answer, or null when a page is refused or unreadable or the list goes on past {@link MAX_PAGES} pages. `itemsOf` picks the page's items and the total the host says exist from the parsed answer.
 * @param gh the async `gh` runner the pages are read through
 * @param path the API path of the list, with any query it already has
 * @param itemsOf picks a page's items and its total from the parsed answer
 */
async function readPages<Item>(gh: AsyncGh, path: string, itemsOf: PageItemsOf<Item>): Promise<Item[] | null> {
  const found: Item[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const step = await takeNextPage({ gh, path, page }, found, itemsOf);
    if (step.kind !== "more") return step.kind === "whole" ? step.found : null;
  }
  return null;
}

/**
 * Reads one page of the list and adds its items to `found`: the result of {@link takePage}.
 * @param request the page to read: the async `gh` runner, the API path of the list, and the page, from 1
 * @param found the items read so far
 * @param itemsOf picks a page's items and its total from the parsed answer
 */
async function takeNextPage<Item>(request: PageRequest, found: Item[], itemsOf: PageItemsOf<Item>): Promise<PageStep<Item>> {
  const { gh, path, page } = request;
  const pagePath = `${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE_SIZE}&page=${page}`;
  const answer = JSON.parse(await gh(["api", pagePath]));
  return takePage(found, itemsOf(answer));
}

/** Adds the `items` of a page, of which the host says `total` exist, to `found`, and answers whole with `found` when the list is complete, stuck when it cannot be completed, and more when more pages are to be read. An empty page while the host says more exist is a list that cannot be completed. */
function takePage<Item>(found: Item[], { items, total }: PageItems<Item>): PageStep<Item> {
  if (!Array.isArray(items) || !Number.isSafeInteger(total)) return { kind: "stuck" };
  found.push(...items);
  if (found.length >= (total as number)) return { kind: "whole", found };
  if (items.length === 0) return { kind: "stuck" };
  return { kind: "more" };
}

/**
 * The jobs of run `id`, every attempt included, or null when they could not be read. The query asks `filter=all`, since the default, `latest`, leaves out the attempts a re-run replaced, and those ran and were billed too.
 * @param repository the repository as `owner/name`
 * @param id the run's id
 * @param gh the async `gh` runner the pages are read through
 */
async function jobsOfRun(repository: string, id: number, gh: AsyncGh): Promise<BranchCiRun["jobs"] | null> {
  const read = await readPages<ListedJobAnswer>(gh, `repos/${repository}/actions/runs/${id}/jobs?filter=all`, (page) => ({ items: page?.jobs, total: page?.total_count }));
  const jobs = read?.map(jobOf);
  return jobs === undefined || jobs.includes(null) ? null : (jobs as BranchCiRun["jobs"]);
}

/**
 * One job as the board bills it: its runner's labels and its times, or null for a job whose shape this does not know.
 * @param job the job as the jobs read gives it
 */
function jobOf(job: ListedJobAnswer): BranchCiRun["jobs"][number] | null {
  if (!isTimeOrUnset(job?.started_at) || !isTimeOrUnset(job?.completed_at) || !areLabels(job?.labels)) return null;
  return { labels: job.labels, startedAt: job.started_at ?? null, completedAt: job.completed_at ?? null };
}
