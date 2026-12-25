// @ts-check
import type { SinceRead } from "../contracts/code-host-rows.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import { WindowCutShort } from "../../ticket-port/window-cut-short.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "./code-host-rows.ts";
import { closedUnmerged } from "./pull-closed.ts";

/** A job of a release run as the health reading reads it: its conclusion, and the names of its steps that failed. */
export type FakeReleaseJob = { id: number; name: string; conclusion: string | null; failedSteps?: string[] };

/** A release run of `release.yml` on `main`, as the health reading reads it. */
export type FakeReleaseRun = { id: number; event: string; status: string; conclusion: string | null; sha: string; createdAt: string; updatedAt: string; url: string };

/** A pull request of a repository other than the world's own, as the retro's merged reads read it: a pull request, the time it was last updated (absent: when it merged, else when it was created) and the commit it merged at. `files` are the paths it changes. */
export type FakeForeignPull = FakeRowPull & { updatedAt?: string; mergeCommit?: string };

/** What the health, retro and DORA readings read beyond the world's own rows and pull requests. */
export type FakeHealth = {
  /** The pull requests of repositories other than the world's own, by `owner/name`. A repository with an entry here (even an empty one) is a repository the world HOLDS; the rows of another repository are `world.foreignRows` (`holdRepository`). */
  foreignPulls: Map<string, FakeForeignPull[]>;
  /** The repositories a team reaches, by `org/team`: each repository and the level the team holds on it (`admin`, `maintain`, `push`, `triage`, `pull`, `none`). */
  teamRepositories: Map<string, { repo: string; level: string }[]>;
  /** The release workflow's runs by repository, newest first; the jobs of a run by `repo#runId`; the files of `.changeset/` by repository. */
  releaseRuns: Map<string, FakeReleaseRun[]>;
  releaseJobs: Map<string, FakeReleaseJob[]>;
  changesets: Map<string, string[]>;
};

export const emptyHealth = (): FakeHealth => ({ foreignPulls: new Map(), teamRepositories: new Map(), releaseRuns: new Map(), releaseJobs: new Map(), changesets: new Map() });

const isHome = (world: FakeRowsWorld, repo: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repo);

const foreignRowsOf = (world: FakeRowsWorld, repo: string): FakeRow[] => [...world.foreignRows].filter(([key]) => key.startsWith(`${repo}#`)).map(([, row]) => row);

/**
 * Does the world hold `repo`: is it the world's own, or has a test seeded its pull requests or rows (`holdRepository`)? A repository it holds nothing of cannot be asked about.
 * @param world the fake world the test seeds
 * @param repo the repository asked about
 */
const holds = (world: FakeRowsWorld, repo: string): boolean => isHome(world, repo) || world.reports.health.foreignPulls.has(repo) || foreignRowsOf(world, repo).length > 0;

/**
 * Say the world holds `repo`, with these rows and pull requests (both may be empty: a repository with nothing open is not a repository that cannot be read).
 * @param world the fake world the test seeds
 * @param repo the repository the world holds
 * @param options the rows and pull requests of the repository
 * @param options.rows the rows of the repository, each keyed by its number
 * @param options.pulls the pull requests of the repository
 */
export function holdRepository(world: FakeRowsWorld, repo: string, { rows = [], pulls = [] }: { rows?: FakeRow[]; pulls?: FakeForeignPull[] } = {}): void {
  world.reports.health.foreignPulls.set(repo, pulls);
  for (const row of rows) world.foreignRows.set(`${repo}#${row.number}`, row);
}

const seeded = <T>(held: T | undefined, what: string): T => {
  if (held === undefined) throw new Error(`the fake holds no ${what}`);
  return held;
};

const LEVELS = ["admin", "maintain", "push", "triage", "pull"];

const DEFAULT_PAGES = 10;

type Operations = Pick<CodeHostRows, "teamRepositoriesTextOf" | "lastMergeTextOf" | "releaseRunsOf" | "releaseJobsOf" | "changesetNamesOf" | "openRowLabelsOf" | "openPullsNamingRowsOf">;

export function healthOperations(world: FakeRowsWorld): Operations {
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
      return shape === "named" ? jobs.map(({ name, conclusion }) => ({ name, conclusion })) : jobs.filter((job) => job.conclusion === "failure").map(({ id, name, failedSteps }) => ({ id, name, steps: failedSteps ?? [] }));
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
      const merged = pullsOf(world, repo).flatMap((pull) => (pull.merged && pull.mergedAt !== null ? [pull.mergedAt] : [])).sort();
      return `${merged.at(-1) ?? "null"}\n`;
    },
  };
}

function openRowsAndPullsOperations(world: FakeRowsWorld): Pick<CodeHostRows, "openRowLabelsOf" | "openPullsNamingRowsOf"> {
  return {
    openRowLabelsOf: ({ repo, limit }) => (refusal(world, "openRowLabelsOf", repo), rowsOf(world, repo)).filter((row) => row.state === "OPEN").sort((a, b) => b.number - a.number).slice(0, limit).map((row) => ({ number: row.number, labels: row.labels.map((name) => ({ name })) })),
    openPullsNamingRowsOf: ({ repo, limit }) => (refusal(world, "openPullsNamingRowsOf", repo), pullsOf(world, repo)).filter((pull) => !pull.merged && !closedUnmerged(pull)).sort((a, b) => b.number - a.number).slice(0, limit)
      .map((pull) => ({ number: pull.number, body: pull.body, headRefName: pull.headRefName, labels: pull.labels.map((name) => ({ name })) })),
  };
}

/**
 * The rows of `repo`: the world's own, or the foreign rows of that repository. A repository the world holds nothing for is a refused read.
 * @param world the fake world the test seeds
 * @param repo the repository whose rows are read
 */
function rowsOf(world: FakeRowsWorld, repo: string): FakeRow[] {
  if (isHome(world, repo)) return [...world.rows.values()];
  if (!holds(world, repo)) throw new Error(`the fake holds no rows of ${repo}`);
  return foreignRowsOf(world, repo);
}

/**
 * The pull requests of `repo`: the world's own, or those a test seeded for another repository. A repository the world holds nothing for is a refused read.
 * @param world the fake world the test seeds
 * @param repo the repository whose pull requests are read
 */
function pullsOf(world: FakeRowsWorld, repo: string): FakeForeignPull[] {
  if (isHome(world, repo)) return [...world.pulls.values()];
  const held = world.reports.health.foreignPulls.get(repo);
  if (held === undefined) throw new Error(`the fake holds no pull requests of ${repo}`);
  return held;
}

/**
 * A read refused: the error `world.failures` names for the operation, or for the operation on this repository alone (`<operation> <owner/name>`).
 * @param world the fake world the test seeds
 * @param operation the operation that is asked
 * @param repo the repository the operation is asked of
 */
function refusal(world: FakeRowsWorld, operation: string, repo: string): void {
  const refused = world.failures.get(`${operation} ${repo}`) ?? world.failures.get(operation);
  if (refused !== undefined) throw refused;
}

/**
 * The rows' list reads answer the world's own rows whatever repository they are asked of, so the retro, which reads several repositories, needs this wrapper: a test wraps the fake once with it.
 * @param host the fake host whose list reads are wrapped
 */
export function withRepositoryReads<H extends { rows?: CodeHostRows; rowsWorld: FakeRowsWorld }>(host: H): H {
  const world = host.rowsWorld;
  const rows = host.rows!;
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
    const repo = ask.repo ?? "";
    if (isHome(world, repo)) return byLabel(ask);
    refusal(world, "readRowsByLabel", repo);
    if (!holds(world, repo)) throw new Error(`the fake holds no rows of ${repo}`);
    const found = foreignRowsOf(world, repo).filter((row) => row.state === ask.state && row.labels.includes(ask.label)).sort((a, b) => b.number - a.number);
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
    const base = (node: any) => request.base === undefined || node.baseRefName === request.base;
    if ("newest" in request.window) return window({ kind: "pullRequests", states, orderBy: "CREATED_AT", repo: request.repo, select: request.select, newest: request.window.newest }).filter(base).map(flatNode);
    const from = Date.parse(request.window.since);
    return window({ kind: "pullRequests", states, orderBy: "UPDATED_AT", repo: request.repo, select: request.select, since: request.window.since, maxPages: request.window.maxPages })
      .filter((node) => Date.parse(node.mergedAt) >= from && base(node)).map(flatNode);
  };
}

function flatNode(node: any) {
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, Array.isArray((value as { nodes?: unknown })?.nodes) ? (value as { nodes: unknown[] }).nodes : value]));
}

function sinceWindow(world: FakeRowsWorld, pageSize: number, ask: SinceRead): any[] {
  const field = ask.orderBy === "CREATED_AT" ? "createdAt" : "updatedAt";
  const newestFirst = nodesOfWindow(world, ask).sort((a, b) => Date.parse(b[field]) - Date.parse(a[field]));
  if (ask.newest !== undefined) return newestFirst.slice(0, ask.newest);
  const from = Date.parse(String(ask.since));
  const limit = (ask.maxPages ?? DEFAULT_PAGES) * pageSize;
  if (newestFirst.length > limit && newestFirst.slice(0, limit).every((node) => Date.parse(node[field]) >= from)) {
    throw new WindowCutShort(`the ${ask.kind} of ${ask.repo} since ${ask.since}: more than ${limit} rows, so the window may be cut short`);
  }
  return newestFirst.filter((node) => Date.parse(node[field]) >= from);
}

function nodesOfWindow(world: FakeRowsWorld, ask: SinceRead): any[] {
  return ask.kind === "issues" ? foreignRowsOf(world, ask.repo).filter((row) => ask.states.includes(row.state)).map(rowNode)
    : pullsOf(world, ask.repo).filter((pull) => ask.states.includes(pull.merged ? "MERGED" : closedUnmerged(pull) ? "CLOSED" : "OPEN")).map(pullNode);
}

function rowNode(row: FakeRow) {
  return { number: row.number, title: row.title, body: row.body, state: row.state, createdAt: row.createdAt, updatedAt: row.updatedAt ?? row.closedAt ?? row.createdAt, closedAt: row.closedAt,
    labels: labelsOf(row.labels), blockedBy: { nodes: row.blockedBy.map((number) => ({ number })) }, comments: { nodes: row.comments.map((c) => ({ body: c.body, createdAt: c.createdAt, ...(c.author === undefined ? {} : { author: { login: c.author } }) })) } };
}

function pullNode(pull: FakeForeignPull) {
  return { number: pull.number, title: pull.title ?? "", body: pull.body, headRefName: pull.headRefName, baseRefName: pull.baseRefName ?? "main", isDraft: pull.isDraft, labels: labelsOf(pull.labels),
    state: pull.merged ? "MERGED" : closedUnmerged(pull) ? "CLOSED" : "OPEN", createdAt: pull.createdAt, updatedAt: pull.updatedAt ?? pull.mergedAt ?? pull.closedAt ?? pull.createdAt, mergedAt: pull.mergedAt,
    mergeCommit: pull.mergeCommit === undefined ? null : { oid: pull.mergeCommit }, files: { nodes: (pull.files ?? []).map((path) => ({ path })) } };
}

function labelsOf(names: string[]) {
  return { nodes: names.map((name) => ({ name })) };
}
