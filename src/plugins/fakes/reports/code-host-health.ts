// @ts-check
import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { present } from "../../../lib/present.ts";
import { WindowCutShortError } from "../../../ticket-port/window-cut-short.ts";
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { SinceRead } from "../../contracts/code-host-rows/record-shapes.types.ts";
import type { FakeRow, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import { hasNodeList } from "../rows/code-host-rows-windows.ts";
import type { FakeForeignPull, FakeHealth, FakeWindowNode, HealthOperations, HeldRepositoryContents, HostWithRowReads } from "./code-host-health.types.ts";

export type { FakeForeignPull } from "./code-host-health.types.ts";
import { isClosedUnmerged } from "../pulls/pull-closed.ts";

export const emptyHealth = (): FakeHealth => ({ foreignPulls: new Map(), teamRepositories: new Map(), releaseRuns: new Map(), releaseJobs: new Map(), changesets: new Map() });

const isHome = (world: FakeRowsWorld, repository: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repository);

const foreignRowsOf = (world: FakeRowsWorld, repository: string): FakeRow[] => world.foreignRows.entries().filter(([key]) => key.startsWith(`${repository}#`)).map(([, row]) => row).toArray();

/**
 * Does the world hold `repository`: is it the world's own, or has a test seeded its pull requests or rows (`holdRepository`)? A repository it holds nothing of cannot be asked about.
 * @param world the fake world the test seeds
 * @param repository the repository asked about
 */
const doesHold = (world: FakeRowsWorld, repository: string): boolean => isHome(world, repository) || world.reports.health.foreignPulls.has(repository) || foreignRowsOf(world, repository).length > 0;

/**
 * Say the world holds `repository`, with these rows and pull requests (both may be empty: a repository with nothing open is not a repository that cannot be read).
 * @param world the fake world the test seeds
 * @param repository the repository the world holds
 * @param options the rows and pull requests of the repository
 * @param options.rows the rows of the repository, each keyed by its number
 * @param options.pulls the pull requests of the repository
 */
export function holdRepository(world: FakeRowsWorld, repository: string, { rows = [], pulls = [] }: HeldRepositoryContents = {}): void {
  world.reports.health.foreignPulls.set(repository, pulls);
  for (const row of rows) world.foreignRows.set(`${repository}#${row.number}`, row);
}

const seeded = <T>(held: T | undefined, what: string): T => {
  if (held === undefined) throw new Error(`the fake holds no ${what}`);
  return held;
};

const LEVELS = ["admin", "maintain", "push", "triage", "pull"];

const DEFAULT_PAGES = 10;

export function healthOperations(world: FakeRowsWorld): HealthOperations {
  return {
    ...releaseOperations(world),
    ...repositoryTextOperations(world),
    ...openRowsAndPullsOperations(world),
  };
}

function releaseOperations(world: FakeRowsWorld): Pick<CodeHostRows, "releaseRunsOf" | "releaseJobsOf" | "changesetNamesOf"> {
  const health = world.reports.health;
  return {
    releaseRunsOf: ({ repo }) => structuredClone(seeded(health.releaseRuns.get(repo), `release runs of ${repo}`)),
    releaseJobsOf: ({ repo, runId, shape }) => {
      const jobs = seeded(health.releaseJobs.get(`${repo}#${runId}`), `jobs of run ${repo}#${runId}`);
      return shape === "named" ? jobs.map(({ name, conclusion }) => ({ name, ...(conclusion !== null && { conclusion }) })) : jobs.filter((job) => job.conclusion === "failure").map(({ id, name, failedSteps = [] }) => ({ id, name, steps: failedSteps }));
    },
    changesetNamesOf: ({ repo }) => [...seeded(health.changesets.get(repo), `.changeset/ of ${repo}`)],
  };
}

function repositoryTextOperations(world: FakeRowsWorld): Pick<CodeHostRows, "teamRepositoriesTextOf" | "lastMergeTextOf"> {
  const health = world.reports.health;
  return {
    teamRepositoriesTextOf: ({ org, team }) => seeded(health.teamRepositories.get(`${org}/${team}`), `team ${org}/${team}`)
      .map(({ repo, level }) => [repo, ...LEVELS.map((name, at) => String(level !== "none" && at >= LEVELS.indexOf(level)))].join("\t")).map((line) => `${line}\n`).join(""),
    lastMergeTextOf: ({ repo }) => {
      const merged = pullsOf(world, repo).flatMap((pull) => (pull.merged && pull.mergedAt !== null ? [pull.mergedAt] : [])).toSorted(compareCodeUnits);
      return `${merged.at(-1) ?? "null"}\n`;
    },
  };
}

function openRowsAndPullsOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openRowLabelsOf" | "openPullsNamingRowsOf"> {
  return {
    openRowLabelsOf: ({ repo, limit }) => (refusal(world, "openRowLabelsOf", repo), rowsOf(world, repo)).filter((row) => row.state === "OPEN").toSorted((a, b) => b.number - a.number).slice(0, limit).map((row) => ({ number: row.number, labels: row.labels.map((name) => ({ name })) })),
    openPullsNamingRowsOf: ({ repo, limit }) => (refusal(world, "openPullsNamingRowsOf", repo), pullsOf(world, repo)).filter((pull) => !pull.merged && !isClosedUnmerged(pull)).toSorted((a, b) => b.number - a.number).slice(0, limit)
      .map((pull) => ({ number: pull.number, body: pull.body, headRefName: pull.headRefName, labels: pull.labels.map((name) => ({ name })) })),
  };
}

/**
 * The rows of `repository`: the world's own, or the foreign rows of that repository. A repository the world holds nothing for is a refused read.
 * @param world the fake world the test seeds
 * @param repository the repository whose rows are read
 */
function rowsOf(world: FakeRowsWorld, repository: string): FakeRow[] {
  if (isHome(world, repository)) return world.rows.values().toArray();
  if (!doesHold(world, repository)) throw new Error(`the fake holds no rows of ${repository}`);
  return foreignRowsOf(world, repository);
}

/**
 * The pull requests of `repository`: the world's own, or those a test seeded for another repository. A repository the world holds nothing for is a refused read.
 * @param world the fake world the test seeds
 * @param repository the repository whose pull requests are read
 */
function pullsOf(world: FakeRowsWorld, repository: string): FakeForeignPull[] {
  if (isHome(world, repository)) return world.pulls.values().toArray();
  const held = world.reports.health.foreignPulls.get(repository);
  if (held === undefined) throw new Error(`the fake holds no pull requests of ${repository}`);
  return held;
}

/**
 * A read refused: the error `world.failures` names for the operation, or for the operation on this repository alone (`<operation> <owner/name>`).
 * @param world the fake world the test seeds
 * @param operation the operation that is asked
 * @param repository the repository the operation is asked of
 */
function refusal(world: FakeRowsWorld, operation: string, repository: string): void {
  const refused = world.failures.get(`${operation} ${repository}`) ?? world.failures.get(operation);
  if (refused !== undefined) throw refused;
}

/**
 * The rows' list reads answer the world's own rows whatever repository they are asked of, so the retro, which reads several repositories, needs this wrapper: a test wraps the fake once with it.
 * @param host the fake host whose list reads are wrapped
 */
export function withRepositoryReads<H extends HostWithRowReads>(host: H): H {
  const world = host.rowsWorld;
  const rows = present(host.rows, "the row reads of the fake code host");
  const [byLabel, since, merged] = [rows.readRowsByLabel, rows.readRowsSince, rows.readMergedPullRequests];
  const pageSize = rows.sincePageSize;
  const window = (ask: SinceRead) => sinceWindow(world, pageSize, ask);
  rows.readRowsByLabel = readRowsByLabelOf(world, byLabel);
  rows.readRowsSince = readRowsSinceOf(world, since, window);
  rows.readMergedPullRequests = readMergedOf(world, merged, window);
  return host;
}

function readRowsByLabelOf(world: FakeRowsWorld, byLabel: CodeHostRows["readRowsByLabel"]): CodeHostRows["readRowsByLabel"] {
  return (ask) => {
    const repository = ask.repo ?? "";
    if (isHome(world, repository)) return byLabel(ask);
    refusal(world, "readRowsByLabel", repository);
    if (!doesHold(world, repository)) throw new Error(`the fake holds no rows of ${repository}`);
    const found = foreignRowsOf(world, repository).filter((row) => row.state === ask.state && row.labels.includes(ask.label)).toSorted((a, b) => b.number - a.number);
    return (ask.newest === undefined ? found : found.slice(0, ask.newest)).map(rowNode);
  };
}

function readRowsSinceOf(world: FakeRowsWorld, since: CodeHostRows["readRowsSince"], window: (ask: SinceRead) => ReturnType<typeof sinceWindow>): CodeHostRows["readRowsSince"] {
  return (request) => {
    const { repo } = request.ask;
    if (isHome(world, repo)) return since(request);
    refusal(world, "readRowsSince", repo);
    return window(request.ask);
  };
}

function readMergedOf(world: FakeRowsWorld, merged: CodeHostRows["readMergedPullRequests"], window: (ask: SinceRead) => ReturnType<typeof sinceWindow>): CodeHostRows["readMergedPullRequests"] {
  return (request) => {
    if (isHome(world, request.repo)) return merged(request);
    refusal(world, "readMergedPullRequests", request.repo);
    const states = ["MERGED"] as const;
    const isOnBase = (node: FakeWindowNode) => request.base === undefined || node.baseRefName === request.base;
    if ("newest" in request.window) return window({ kind: "pullRequests", states, orderBy: "CREATED_AT", repo: request.repo, select: request.select, newest: request.window.newest }).filter(isOnBase).map(flatNode);
    const from = Date.parse(request.window.since);
    return window({ kind: "pullRequests", states, orderBy: "UPDATED_AT", repo: request.repo, select: request.select, since: request.window.since, maxPages: request.window.maxPages })
      .filter((node) => Date.parse(String(node.mergedAt)) >= from && isOnBase(node)).map(flatNode);
  };
}

function flatNode(node: FakeWindowNode) {
  return Object.fromEntries(Object.entries(node).map(([key, value]: [string, unknown]) => [key, hasNodeList(value) ? value.nodes : value]));
}

function sinceWindow(world: FakeRowsWorld, pageSize: number, ask: SinceRead): FakeWindowNode[] {
  const field = ask.orderBy === "CREATED_AT" ? "createdAt" : "updatedAt";
  const newestFirst = nodesOfWindow(world, ask).toSorted((a, b) => Date.parse(b[field]) - Date.parse(a[field]));
  if (ask.newest !== undefined) return newestFirst.slice(0, ask.newest);
  const from = Date.parse(String(ask.since));
  const limit = (ask.maxPages ?? DEFAULT_PAGES) * pageSize;
  if (newestFirst.length > limit && newestFirst.slice(0, limit).every((node) => Date.parse(node[field]) >= from)) {
    throw new WindowCutShortError(`the ${ask.kind} of ${ask.repo} since ${ask.since}: more than ${limit} rows, so the window may be cut short`);
  }
  return newestFirst.filter((node) => Date.parse(node[field]) >= from);
}

function nodesOfWindow(world: FakeRowsWorld, ask: SinceRead): FakeWindowNode[] {
  return ask.kind === "issues" ? foreignRowsOf(world, ask.repo).filter((row) => ask.states.includes(row.state)).map(rowNode)
    : pullsOf(world, ask.repo).filter((pull) => ask.states.includes(pull.merged ? "MERGED" : (isClosedUnmerged(pull) ? "CLOSED" : "OPEN"))).map(pullNode);
}

function rowNode(row: FakeRow) {
  return { number: row.number, title: row.title, body: row.body, state: row.state, createdAt: row.createdAt, updatedAt: row.updatedAt ?? row.closedAt ?? row.createdAt, ...(row.closedAt !== null && { closedAt: row.closedAt }),
    labels: labelsOf(row.labels), blockedBy: { nodes: row.blockedBy.map((number) => ({ number })) }, comments: { nodes: row.comments.map((c) => ({ body: c.body, createdAt: c.createdAt, ...(c.author !== undefined && { author: { login: c.author } }) })) } };
}

function pullNode(pull: FakeForeignPull) {
  return { number: pull.number, title: pull.title ?? "", body: pull.body, headRefName: pull.headRefName, baseRefName: pull.baseRefName ?? "main", isDraft: pull.isDraft, labels: labelsOf(pull.labels),
    state: pull.merged ? "MERGED" : (isClosedUnmerged(pull) ? "CLOSED" : "OPEN"), createdAt: pull.createdAt, updatedAt: pull.updatedAt ?? pull.mergedAt ?? pull.closedAt ?? pull.createdAt, ...(pull.mergedAt !== null && { mergedAt: pull.mergedAt }),
    ...(pull.mergeCommit !== undefined && { mergeCommit: { oid: pull.mergeCommit } }), files: { nodes: (pull.files ?? []).map((path) => ({ path })) } };
}

function labelsOf(names: string[]) {
  return { nodes: names.map((name) => ({ name })) };
}
