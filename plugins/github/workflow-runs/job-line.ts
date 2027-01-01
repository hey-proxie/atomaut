// @ts-check
/**
 * The line for an organisation's jobs (contract 5.19, HEY-690). The repositories and their open pull requests come from one GraphQL call (one for each 100), each repository's queued and running runs from REST, conditional on what was
 * read before so an unchanged list costs nothing, and the jobs of those runs from one GraphQL call for each 100 of their check suites. A run's age says nothing, since GitHub lists runs that hold no job for months: only a job that waits counts.
 *
 * NULL IS NEVER AN EMPTY LINE: any call that fails, a GraphQL answer with errors or a missing node, a list of more than {@link MAX_RUNS} runs and a check suite with more waiting jobs than one page are all null.
 */
import type { JobLine, OpenPulls } from "../../../src/plugins/contracts/code-host/ci.types.ts";
import type { JobLineReaders, LineData, ListedRepository, ListedRun, Query, RunPage, SuiteJobs } from "./job-line.types.ts";

/** The most runs of one repository and status that are read. */
export const MAX_RUNS = 500;

/** How many runs one REST page, and check suites one GraphQL call, hold. */
const PAGE = 100;

/** The statuses of a run that may hold a job that waits or runs. */
const STATUSES = ["queued", "in_progress"] as const;

const REPOSITORIES_QUERY = "query($owner: String!, $after: String) { repositoryOwner(login: $owner) { repositories(first: 100, after: $after, isArchived: false, ownerAffiliations: [OWNER]) { pageInfo { hasNextPage endCursor } nodes { nameWithOwner pullRequests(states: OPEN, first: 100) { totalCount nodes { url } } } } } }";

const SUITES_QUERY = "query($ids: [ID!]!) { nodes(ids: $ids) { ... on CheckSuite { queued: checkRuns(first: 100, filterBy: { status: QUEUED }) { pageInfo { hasNextPage } nodes { startedAt } } running: checkRuns(first: 1, filterBy: { status: IN_PROGRESS }) { totalCount } } } }";

/**
 * The line for the jobs of `organisation`, or null for "could not ask".
 * @param organisation the owner whose repositories are read
 * @param readers the runners the reads go through
 */
export async function readJobLine(organisation: string, readers: JobLineReaders): Promise<JobLine | null> {
  try {
    return await wholeLine(organisation, readers);
  } catch {
    return null;
  }
}

/** The line of `organisation` through `readers`. THROWS for any part that cannot be read. */
async function wholeLine(organisation: string, readers: JobLineReaders): Promise<JobLine> {
  const repositories = await repositoriesOf(organisation, readers, null);
  const suites: string[] = [];
  for (const { nameWithOwner } of repositories) suites.push(...(await suitesOf(nameWithOwner, readers)));
  const jobs = await jobsOf(suites, readers);
  return { ...jobs, openPulls: openPullsOf(repositories) };
}

/** Every repository of `organisation` that is not archived, from the page after the cursor `after`, read through `readers`. */
async function repositoriesOf(organisation: string, readers: JobLineReaders, after: string | null): Promise<ListedRepository[]> {
  const cursor = after === null ? [] : ["-f", `after=${after}`];
  const data = await queried(readers, { query: REPOSITORIES_QUERY, variables: ["-f", `owner=${organisation}`, ...cursor] });
  const page = data.repositoryOwner.repositories;
  const found = page.nodes.map((node) => {
    if (node === null) throw new Error("a repository could not be read");
    return node;
  });
  return page.pageInfo.hasNextPage ? [...found, ...(await repositoriesOf(organisation, readers, page.pageInfo.endCursor))] : found;
}

/** The `data` that a reader's `run` gets for the GraphQL call `asked`. THROWS for an answer with errors or no data. */
async function queried({ run }: JobLineReaders, asked: Query): Promise<LineData> {
  const answer = JSON.parse(await run(["api", "graphql", "-f", `query=${asked.query}`, ...asked.variables]));
  if (answer?.errors !== undefined || !answer?.data) throw new Error("GraphQL did not answer whole");
  return answer.data;
}

const openPullsOf = (repositories: readonly ListedRepository[]): Record<string, OpenPulls> =>
  Object.fromEntries(repositories.map((repository) => [repository.nameWithOwner.toLowerCase(), listedPulls(repository)]));

const listedPulls = ({ pullRequests }: ListedRepository): OpenPulls =>
  ({ count: pullRequests.totalCount, urls: pullRequests.nodes.flatMap((node) => (node === null ? [] : node.url)) });

/** The check suites of the queued and running runs of `repository`, its lists read through `rest`. */
async function suitesOf(repository: string, { rest }: JobLineReaders): Promise<string[]> {
  const suites: string[] = [];
  for (const status of STATUSES) suites.push(...(await suitesInStatus(`repos/${repository}/actions/runs?status=${status}&per_page=${PAGE}`, rest)));
  return suites;
}

/** The check suites of the runs the list at `path` holds, from its page `page` on, read through `rest`. */
async function suitesInStatus(path: string, rest: JobLineReaders["rest"], page = 1): Promise<string[]> {
  const listed: RunPage = JSON.parse(await rest(["api", page === 1 ? path : `${path}&page=${page}`]));
  const { total_count: total, workflow_runs: runs } = listed;
  if (typeof total !== "number" || !Array.isArray(runs) || total > MAX_RUNS) throw new Error("the list of runs could not be read whole");
  const suites = runs.map(suiteOf);
  return total > page * PAGE ? [...suites, ...(await suitesInStatus(path, rest, page + 1))] : suites;
}

/** The check suite `run`, a listed workflow run, names. THROWS for one that names none. */
function suiteOf(run: ListedRun): string {
  if (typeof run?.check_suite_node_id !== "string") throw new TypeError("a run names no check suite");
  return run.check_suite_node_id;
}

/** The jobs of `suites`, asked through `readers`, each suite once: a run that moved from queued to running between the two lists is in both. */
async function jobsOf(suites: readonly string[], readers: JobLineReaders): Promise<Pick<JobLine, "running" | "waitingSince">> {
  const ids = [...new Set(suites)];
  const read: SuiteJobs[] = [];
  for (let at = 0; at < ids.length; at += PAGE) read.push(...(await suitePage(ids.slice(at, at + PAGE), readers)));
  return { running: read.reduce((sum, suite) => sum + suite.running.totalCount, 0), waitingSince: read.flatMap(waitsOf) };
}

/** The check suites named by `ids`, one call through `readers`. THROWS unless each is read and holds every waiting job it has. */
async function suitePage(ids: readonly string[], readers: JobLineReaders): Promise<SuiteJobs[]> {
  const { nodes } = await queried(readers, { query: SUITES_QUERY, variables: ids.flatMap((id) => ["-f", `ids[]=${id}`]) });
  return nodes.map(wholeSuite);
}

/** `suite`, when it was read and holds every waiting job it has. THROWS otherwise. */
function wholeSuite(suite: SuiteJobs | null): SuiteJobs {
  if (!suite?.queued || suite.queued.pageInfo.hasNextPage) throw new Error("a check suite could not be read whole");
  return suite;
}

/** When each queued job of `suite` began to wait (ms). THROWS for one that says no time. */
const waitsOf = (suite: SuiteJobs): number[] =>
  suite.queued.nodes.map((job) => {
    const since = Date.parse(job?.startedAt ?? "");
    if (Number.isNaN(since)) throw new TypeError("a waiting job says no time");
    return since;
  });
