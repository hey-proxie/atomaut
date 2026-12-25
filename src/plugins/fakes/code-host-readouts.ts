// @ts-check
import type { PathCommit, ProbeReading, ProjectedIssue, PullDepthFacts, TimelineEvent, WorkflowDefinition } from "../contracts/code-host-rows-readouts.types.ts";
import type { FakeRow, FakeRowsWorld } from "./code-host-rows-world/index.types.ts";
import type { PullStateFacts } from "./code-host-misc.types.ts";
import type { FakeCommit, FakeHistory, FakePullDetail, FakeReadouts, FakeWorkflow, PathCommitsQuery, ReadoutsOperations, WorkflowRead } from "./code-host-readouts.types.ts";
import type { WorldRead } from "./code-host-gate.types.ts";
import { isClosedUnmerged } from "./pull-closed.ts";

export const emptyReadouts = (): FakeReadouts => ({ trees: new Map(), workflows: new Map(), files: new Map(), histories: new Map(), pulls: new Map(), associated: new Map(), probes: new Map(), probeAsks: [] });

/**
 * Records the read in the world's calls (the operation and what it was about), then makes it.
 * @param world the seeded world, whose calls it records
 * @param line the operation and what it is about, as the calls name it
 * @param read the read itself, made once the line is recorded
 */
const noted = <T>(world: FakeRowsWorld, line: string, read: WorldRead<T>): T => {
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

const isOpenPull = (pull: PullStateFacts): boolean => !pull.merged && !isClosedUnmerged(pull);

export function readoutsOperations(world: FakeRowsWorld): ReadoutsOperations {
  return {
    treeFilesOf: ({ repo }) => noted(world, `treeFilesOf ${repo}`, () => {
      refusal(world, "treeFilesOf", repo);
      const tree = seeded(world.tail.readouts.trees.get(repo), `tree of ${repo}`);
      if (Error.isError(tree)) throw tree;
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
function inventoryOperations(world: FakeRowsWorld): Pick<ReadoutsOperations, "openPullHeadRefsOf" | "issueProjectionOf" | "rowTimelineEventsOf"> {
  return {
    openPullHeadRefsOf: ({ repo }) => noted(world, `openPullHeadRefsOf ${repo}`, () => world.pulls.values().filter(isOpenPull).map((pull) => pull.headRefName).toArray()),
    issueProjectionOf: ({ repo }) => noted(world, `issueProjectionOf ${repo}`, () => issueListingOf(world)),
    rowTimelineEventsOf: ({ repo, number }) => noted(world, `rowTimelineEventsOf ${repo}#${number}`, (): TimelineEvent[] => {
      const events = world.gate.events.get(number) ?? [];
      if (Error.isError(events)) throw events;
      return events.map(({ event, label }) => ({ event, label: { name: label } }));
    }),
  };
}

function issueListingOf(world: FakeRowsWorld): ProjectedIssue[] {
  return [
    ...world.rows.values().map((row) => ({ number: row.number, state: row.state, isPullRequest: false, labels: [...row.labels] })),
    ...world.pulls.values().map((pull) => ({ number: pull.number, state: isOpenPull(pull) ? "OPEN" as const : "CLOSED" as const, isPullRequest: true, labels: [...pull.labels] })),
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
function pullOperations(world: FakeRowsWorld): Pick<ReadoutsOperations, "pullDepthFactsOf" | "pullFilenamesPageOf" | "restRowBodyOf" | "commitAssociatedPullsOf" | "pullFilenamesOf"> {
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

function pullDepthFactsRead(world: FakeRowsWorld, repository: string, number: number): PullDepthFacts {
  refusal(world, "pullDepthFactsOf", repository);
  const pull = pullDetailOf(world, repository, number);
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
function workflowOperations(world: FakeRowsWorld): Pick<ReadoutsOperations, "workflowDefinitionOf" | "rawFileTextOf" | "scheduledRunsOf" | "reportCommentBodiesOf"> {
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
function historyOperations(world: FakeRowsWorld): Pick<ReadoutsOperations, "publishedReleasesOf" | "pathCommitsPageOf" | "commitFilesOf" | "commitPullsOf"> {
  const commitOf = (operation: string, repository: string, sha: string): FakeCommit => seeded(historyOf(world, operation, repository).commits.find((commit) => commit.sha === sha), `commit ${sha} of ${repository}`);
  return {
    publishedReleasesOf: ({ repo, window }) => noted(world, `publishedReleasesOf ${repo}`, () => historyOf(world, "publishedReleasesOf", repo).releases.filter((release) => release.draft !== true).slice(0, window)
      .map(({ tag, publishedAt }) => ({ tag, at: publishedAt }))),
    pathCommitsPageOf: ({ repo, path, page, perPage, since }) => noted(world, `pathCommitsPageOf ${repo} ${path} page ${page}`, () => pathCommitsPageRead(world, { repo, path, page, perPage, since })),
    commitFilesOf: ({ repo, sha }) => noted(world, `commitFilesOf ${repo} ${sha}`, () => structuredClone(commitOf("commitFilesOf", repo, sha).files)),
    commitPullsOf: ({ repo, sha }) => noted(world, `commitPullsOf ${repo} ${sha}`, () => structuredClone(commitOf("commitPullsOf", repo, sha).pulls)),
  };
}

function historyOf(world: FakeRowsWorld, operation: string, repository: string): FakeHistory {
  refusal(world, operation, repository);
  return seeded(world.tail.readouts.histories.get(repository), `history of ${repository}`);
}

function pathCommitsPageRead(world: FakeRowsWorld, query: PathCommitsQuery): PathCommit[] {
  const { repo, path, page, perPage, since } = query;
  const listed = historyOf(world, "pathCommitsPageOf", repo).commits.filter((commit) => doesTouch(commit, path) && (since === null || Date.parse(commit.at) >= Date.parse(since)))
    .toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return listed.slice((page - 1) * perPage, page * perPage).map((commit) => ({ sha: commit.sha, at: commit.at, parents: commit.parents ?? 1 }));
}

function doesTouch(commit: FakeCommit, path: string): boolean {
  return commit.files.some((file) => [file.filename, file.previous_filename].some((name) => name?.startsWith(path)));
}

function workflowOf(world: FakeRowsWorld, read: WorkflowRead): FakeWorkflow {
  refusal(world, read.operation, read.repo);
  return seeded(world.tail.readouts.workflows.get(`${read.repo}/${read.workflow}`), `workflow ${read.workflow} of ${read.repo} (HTTP 404: Not Found)`);
}

function workflowDefinitionRead(world: FakeRowsWorld, repository: string, workflow: string): WorkflowDefinition {
  const { path, state } = workflowOf(world, { operation: "workflowDefinitionOf", repo: repository, workflow });
  return { path, state };
}
