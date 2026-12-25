// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { AssociatedPull, CommitFile, CommitPull, PathCommit, ProbeReading, ProjectedIssue, PullDepthFacts, RowsReadouts, TimelineEvent, WorkflowDefinition } from "../contracts/code-host-rows-readouts.types.ts";
import type { FakeRow, FakeRowsWorld } from "./code-host-rows.ts";
import { closedUnmerged } from "./pull-closed.ts";

/** A workflow as the CI-health reading reads it: the path of its file, whether it is enabled, and the runs a `schedule` started (newest first, as REST lists them). */
export type FakeWorkflow = { path: string; state: string; scheduledRuns: { id: number; event: string; created_at: string; conclusion?: string | null; status?: string | null }[] };

/** A commit of `main` as release-behind-main reads it: when it was committed, how many parents it has (a merge commit has two; absent is one), the files it changed and the pull requests it came in by. */
export type FakeCommit = { sha: string; at: string; parents?: number; files: CommitFile[]; pulls: CommitPull[] };

/** A repository's history as release-behind-main reads it: its releases (`draft` ones are left out of the listing) and the commits of `main`. */
export type FakeHistory = { releases: { tag: string; publishedAt: string; draft?: boolean }[]; commits: FakeCommit[] };

/** A pull request as the review depth and the authorship check read it, where the world's own pull request does not hold it (another repository's, or one with line counts). */
export type FakePullDetail = { title: string; body: string; additions: number; deletions: number; files: string[]; changedFiles?: number };

/** What the read-only reporters read of the world beyond its rows and pull requests. */
export type FakeReadouts = {
  /** The tracked files of a repository's default branch, or the error reading them throws; by `owner/name`. */
  trees: Map<string, readonly string[] | Error>;
  /** The workflows of a repository, by `owner/name/<file name>`; and the text of a file, by `owner/name:<path>`. */
  workflows: Map<string, FakeWorkflow>;
  files: Map<string, string>;
  /** The releases and commits of a repository, by `owner/name`. */
  histories: Map<string, FakeHistory>;
  /** A pull request's detail, by `owner/name#number`; the pull requests GitHub associates with a commit, by `owner/name@sha`. */
  pulls: Map<string, FakePullDetail>;
  associated: Map<string, AssociatedPull[]>;
  /** What a conditional probe of a REST path answers, by path; and every ask made so far, in order (`etag` is what the caller sent as `If-None-Match`, `undefined` when it sent none). */
  probes: Map<string, ProbeReading>;
  probeAsks: { path: string; etag: string | undefined }[];
};

export const emptyReadouts = (): FakeReadouts => ({ trees: new Map(), workflows: new Map(), files: new Map(), histories: new Map(), pulls: new Map(), associated: new Map(), probes: new Map(), probeAsks: [] });

/**
 * Records the read in the world's calls (the operation and what it was about), then makes it.
 * @param world the seeded world, whose calls it records
 * @param line the operation and what it is about, as the calls name it
 * @param read the read itself, made once the line is recorded
 */
const noted = <T>(world: FakeRowsWorld, line: string, read: () => T): T => {
  world.calls.push(line);
  return read();
};

/**
 * A held value that is absent is a refused read, never an empty one: "could not ask" is not "nothing is there".
 * @param held the value the world holds, or undefined when it holds none
 * @param what what the world holds, named in the refusal
 */
const seeded = <T>(held: T | undefined, what: string): T => {
  if (held === undefined) throw new Error(`the fake holds no ${what}`);
  return held;
};

const isOpenPull = (pull: { merged: boolean; closedAt?: string | null }): boolean => !pull.merged && !closedUnmerged(pull);

type Operations = Pick<CodeHostRows, keyof RowsReadouts>;

export function readoutsOperations(world: FakeRowsWorld): Operations {
  return {
    treeFilesOf: ({ repo }) => noted(world, `treeFilesOf ${repo}`, () => {
      refusal(world, "treeFilesOf", repo);
      const tree = seeded(world.tail.readouts.trees.get(repo), `tree of ${repo}`);
      if (tree instanceof Error) throw tree;
      return [...tree];
    }),
    ...workflowOperations(world), ...historyOperations(world), ...pullOperations(world), ...inventoryOperations(world),
    conditionalProbeOf: ({ path, etag }) => conditionalProbeRead(world, path, etag),
  };
}

function conditionalProbeRead(world: FakeRowsWorld, path: string, etag: string | undefined): ProbeReading {
  world.tail.readouts.probeAsks.push({ path, etag });
  return structuredClone(seeded(world.tail.readouts.probes.get(path), `probe of ${path}`));
}

/**
 * The reads of the branch inventory: the open pull requests' branches, the issues listing, a row's timeline.
 * @param world the seeded world the reads answer from
 */
function inventoryOperations(world: FakeRowsWorld): Pick<Operations, "openPullHeadRefsOf" | "issueProjectionOf" | "rowTimelineEventsOf"> {
  return {
    openPullHeadRefsOf: ({ repo }) => noted(world, `openPullHeadRefsOf ${repo}`, () => [...world.pulls.values()].filter(isOpenPull).map((pull) => pull.headRefName)),
    issueProjectionOf: ({ repo }) => noted(world, `issueProjectionOf ${repo}`, () => issueListingOf(world)),
    rowTimelineEventsOf: ({ repo, number }) => noted(world, `rowTimelineEventsOf ${repo}#${number}`, (): TimelineEvent[] => {
      const events = world.gate.events.get(number) ?? [];
      if (events instanceof Error) throw events;
      return events.map(({ event, label }) => ({ event, label: { name: label } }));
    }),
  };
}

function issueListingOf(world: FakeRowsWorld): ProjectedIssue[] {
  return [
    ...[...world.rows.values()].map((row) => ({ number: row.number, state: row.state, isPullRequest: false, labels: [...row.labels] })),
    ...[...world.pulls.values()].map((pull) => ({ number: pull.number, state: isOpenPull(pull) ? "OPEN" as const : "CLOSED" as const, isPullRequest: true, labels: [...pull.labels] })),
  ];
}

/**
 * A read refused: the error `world.failures` names for the operation on this repository, or for the operation on every repository.
 * @param world the seeded world, which names the refusals
 * @param operation the operation being read
 * @param repo the repository it reads, as `owner/name`
 */
function refusal(world: FakeRowsWorld, operation: string, repo: string): void {
  const refused = world.failures.get(`${operation} ${repo}`) ?? world.failures.get(operation);
  if (refused !== undefined) throw refused;
}

/**
 * The reads of pull requests and rows: the review depth's state, the commit-liveness watchdog's associated pull requests and the authorship check's file names.
 * @param world the seeded world the reads answer from
 */
function pullOperations(world: FakeRowsWorld): Pick<Operations, "pullDepthFactsOf" | "pullFilenamesPageOf" | "restRowBodyOf" | "commitAssociatedPullsOf" | "pullFilenamesOf"> {
  return {
    pullDepthFactsOf: ({ repo, number }) => noted(world, `pullDepthFactsOf ${repo}#${number}`, () => pullDepthFactsRead(world, repo, number)),
    pullFilenamesPageOf: ({ repo, number, perPage }) => noted(world, `pullFilenamesPageOf ${repo}#${number}`, () => (refusal(world, "pullFilenamesPageOf", repo), pullDetailOf(world, repo, number).files.slice(0, perPage))),
    restRowBodyOf: ({ repo, number }) => noted(world, `restRowBodyOf ${repo}#${number}`, () => (refusal(world, "restRowBodyOf", repo), rowOf(world, repo, number).body)),
    commitAssociatedPullsOf: ({ repo, sha }) => noted(world, `commitAssociatedPullsOf ${repo} ${sha}`, () => {
      refusal(world, "commitAssociatedPullsOf", repo);
      return structuredClone(seeded(world.tail.readouts.associated.get(`${repo}@${sha}`), `pull requests associated with ${repo}@${sha}`));
    }),
    pullFilenamesOf: ({ repo, number }) => noted(world, `pullFilenamesOf ${repo}#${number}`, () => (refusal(world, "pullFilenamesOf", repo), [...pullDetailOf(world, repo, number).files])),
  };
}

function pullDepthFactsRead(world: FakeRowsWorld, repo: string, number: number): PullDepthFacts {
  refusal(world, "pullDepthFactsOf", repo);
  const pull = pullDetailOf(world, repo, number);
  return { changedFiles: pull.changedFiles ?? pull.files.length, additions: pull.additions, deletions: pull.deletions, title: pull.title, body: pull.body };
}

/**
 * Pull request `number` of `repo`: a detail a test seeded, else the world's own pull request (with no changed lines).
 * @param world the seeded world, which holds the pull requests
 * @param repo the repository the pull request is in, as `owner/name`
 * @param number the pull request's number
 */
function pullDetailOf(world: FakeRowsWorld, repo: string, number: number | string): FakePullDetail {
  const seededDetail = world.tail.readouts.pulls.get(`${repo}#${number}`);
  if (seededDetail !== undefined) return seededDetail;
  const own = repo === world.repo ? world.pulls.get(Number(number)) : undefined;
  if (own === undefined) throw new Error(`the fake holds no pull request ${repo}#${number}`);
  return { title: own.title ?? "", body: own.body, additions: 0, deletions: 0, files: own.files ?? [] };
}

/**
 * The row `number` of `repo`: the world's own, or a foreign one a test seeded.
 * @param world the seeded world, which holds the rows
 * @param repo the repository the row is in, as `owner/name`
 * @param number the row's number
 */
function rowOf(world: FakeRowsWorld, repo: string, number: number | string): FakeRow {
  const key = Number(number);
  return seeded(repo === world.repo ? world.rows.get(key) : world.foreignRows.get(`${repo}#${key}`), `row ${repo}#${key}`);
}

/**
 * The reads of the CI-health liveness: a workflow, its file, its scheduled runs and the report issue's comments.
 * @param world the seeded world the reads answer from
 */
function workflowOperations(world: FakeRowsWorld): Pick<Operations, "workflowDefinitionOf" | "rawFileTextOf" | "scheduledRunsOf" | "reportCommentBodiesOf"> {
  return {
    workflowDefinitionOf: ({ repo, workflow }) => noted(world, `workflowDefinitionOf ${repo} ${workflow}`, () => workflowDefinitionRead(world, repo, workflow)),
    rawFileTextOf: ({ repo, path }) => noted(world, `rawFileTextOf ${repo} ${path}`, () => (refusal(world, "rawFileTextOf", repo), seeded(world.tail.readouts.files.get(`${repo}:${path}`), `file ${path} of ${repo}`))),
    scheduledRunsOf: ({ repo, workflow, perPage }) => noted(world, `scheduledRunsOf ${repo} ${workflow}`, () => structuredClone(workflowOf(world, { operation: "scheduledRunsOf", repo, workflow }).scheduledRuns.filter((run) => run.event === "schedule").slice(0, perPage))),
    reportCommentBodiesOf: ({ repo, issue, since }) => noted(world, `reportCommentBodiesOf ${repo}#${issue}`, () => {
      refusal(world, "reportCommentBodiesOf", repo);
      return rowOf(world, repo, issue).comments.filter((comment) => since === null || Date.parse(comment.createdAt) >= Date.parse(since)).map((comment) => comment.body);
    }),
  };
}

/**
 * The reads of a repository's history: its releases, and the commits of `main` under a path.
 * @param world the seeded world the reads answer from
 */
function historyOperations(world: FakeRowsWorld): Pick<Operations, "publishedReleasesOf" | "pathCommitsPageOf" | "commitFilesOf" | "commitPullsOf"> {
  const commitOf = (operation: string, repo: string, sha: string): FakeCommit => seeded(historyOf(world, operation, repo).commits.find((commit) => commit.sha === sha), `commit ${sha} of ${repo}`);
  return {
    publishedReleasesOf: ({ repo, window }) => noted(world, `publishedReleasesOf ${repo}`, () => historyOf(world, "publishedReleasesOf", repo).releases.filter((release) => release.draft !== true).slice(0, window)
      .map(({ tag, publishedAt }) => ({ tag, at: publishedAt }))),
    pathCommitsPageOf: ({ repo, path, page, perPage, since }) => noted(world, `pathCommitsPageOf ${repo} ${path} page ${page}`, () => pathCommitsPageRead(world, { repo, path, page, perPage, since })),
    commitFilesOf: ({ repo, sha }) => noted(world, `commitFilesOf ${repo} ${sha}`, () => structuredClone(commitOf("commitFilesOf", repo, sha).files)),
    commitPullsOf: ({ repo, sha }) => noted(world, `commitPullsOf ${repo} ${sha}`, () => structuredClone(commitOf("commitPullsOf", repo, sha).pulls)),
  };
}

function historyOf(world: FakeRowsWorld, operation: string, repo: string): FakeHistory {
  refusal(world, operation, repo);
  return seeded(world.tail.readouts.histories.get(repo), `history of ${repo}`);
}

function pathCommitsPageRead(world: FakeRowsWorld, query: { repo: string; path: string; page: number; perPage: number; since: string | null }): PathCommit[] {
  const { repo, path, page, perPage, since } = query;
  const listed = historyOf(world, "pathCommitsPageOf", repo).commits.filter((commit) => touches(commit, path) && (since === null || Date.parse(commit.at) >= Date.parse(since)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return listed.slice((page - 1) * perPage, page * perPage).map((commit) => ({ sha: commit.sha, at: commit.at, parents: commit.parents ?? 1 }));
}

function touches(commit: FakeCommit, path: string): boolean {
  return commit.files.some((file) => [file.filename, file.previous_filename].some((name) => name?.startsWith(path)));
}

function workflowOf(world: FakeRowsWorld, read: { operation: string; repo: string; workflow: string }): FakeWorkflow {
  refusal(world, read.operation, read.repo);
  return seeded(world.tail.readouts.workflows.get(`${read.repo}/${read.workflow}`), `workflow ${read.workflow} of ${read.repo} (HTTP 404: Not Found)`);
}

function workflowDefinitionRead(world: FakeRowsWorld, repo: string, workflow: string): WorkflowDefinition {
  const { path, state } = workflowOf(world, { operation: "workflowDefinitionOf", repo, workflow });
  return { path, state };
}
