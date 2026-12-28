// @ts-check
import type { PathCommit, ProbeReading, ProjectedIssue, PullDepthFacts, TimelineEvent, WorkflowDefinition } from "../../contracts/code-host-rows-readouts.types.ts";
import type { FakeRow, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import type { PullStateFacts } from "../repository/code-host-misc.types.ts";
import type { FakeCommit, FakeHistory, FakePullDetail, FakeReadouts, FakeWorkflow, PathCommitsQuery, ReadoutsOperations, WorkflowRead } from "./code-host-readouts.types.ts";
import type { WorldRead } from "../checks/code-host-gate.types.ts";
import { isClosedUnmerged } from "../pulls/pull-closed.ts";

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
    treeFilesOf: ({ repo: repository }) => noted(world, `treeFilesOf ${repository}`, () => {
      refusal(world, "treeFilesOf", repository);
      const tree = seeded(world.tail.readouts.trees.get(repository), `tree of ${repository}`);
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
    openPullHeadRefsOf: ({ repo: repository }) => noted(world, `openPullHeadRefsOf ${repository}`, () => world.pulls.values().filter(isOpenPull).map((pull) => pull.headRefName).toArray()),
    issueProjectionOf: ({ repo: repository }) => noted(world, `issueProjectionOf ${repository}`, () => issueListingOf(world)),
    rowTimelineEventsOf: ({ repo: repository, number }) => noted(world, `rowTimelineEventsOf ${repository}#${number}`, (): TimelineEvent[] => {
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
 * @param repository the repository it reads, as `owner/name`
 */
function refusal(world: FakeRowsWorld, operation: string, repository: string): void {
  const refused = world.failures.get(`${operation} ${repository}`) ?? world.failures.get(operation);
  if (refused !== undefined) throw refused;
}

/**
 * The reads of pull requests and rows: the review depth's state, the commit-liveness watchdog's associated pull requests and the authorship check's file names.
 * @param world the seeded world the reads answer from
 */
function pullOperations(world: FakeRowsWorld): Pick<ReadoutsOperations, "pullDepthFactsOf" | "pullFilenamesPageOf" | "restRowBodyOf" | "commitAssociatedPullsOf" | "pullFilenamesOf"> {
  return {
    pullDepthFactsOf: ({ repo: repository, number }) => noted(world, `pullDepthFactsOf ${repository}#${number}`, () => pullDepthFactsRead(world, repository, number)),
    pullFilenamesPageOf: ({ repo: repository, number, perPage }) => noted(world, `pullFilenamesPageOf ${repository}#${number}`, () => (refusal(world, "pullFilenamesPageOf", repository), pullDetailOf(world, repository, number).files.slice(0, perPage))),
    restRowBodyOf: ({ repo: repository, number }) => noted(world, `restRowBodyOf ${repository}#${number}`, () => (refusal(world, "restRowBodyOf", repository), rowOf(world, repository, number).body)),
    commitAssociatedPullsOf: ({ repo: repository, sha }) => noted(world, `commitAssociatedPullsOf ${repository} ${sha}`, () => {
      refusal(world, "commitAssociatedPullsOf", repository);
      return structuredClone(seeded(world.tail.readouts.associated.get(`${repository}@${sha}`), `pull requests associated with ${repository}@${sha}`));
    }),
    pullFilenamesOf: ({ repo: repository, number }) => noted(world, `pullFilenamesOf ${repository}#${number}`, () => (refusal(world, "pullFilenamesOf", repository), [...pullDetailOf(world, repository, number).files])),
  };
}

function pullDepthFactsRead(world: FakeRowsWorld, repository: string, number: number): PullDepthFacts {
  refusal(world, "pullDepthFactsOf", repository);
  const pull = pullDetailOf(world, repository, number);
  return { changedFiles: pull.changedFiles ?? pull.files.length, additions: pull.additions, deletions: pull.deletions, title: pull.title, body: pull.body };
}

/**
 * Pull request `number` of `repository`: a detail a test seeded, else the world's own pull request (with no changed lines).
 * @param world the seeded world, which holds the pull requests
 * @param repository the repository the pull request is in, as `owner/name`
 * @param number the pull request's number
 */
function pullDetailOf(world: FakeRowsWorld, repository: string, number: number | string): FakePullDetail {
  const seededDetail = world.tail.readouts.pulls.get(`${repository}#${number}`);
  if (seededDetail !== undefined) return seededDetail;
  const own = repository === world.repo ? world.pulls.get(Number(number)) : undefined;
  if (own === undefined) throw new Error(`the fake holds no pull request ${repository}#${number}`);
  return { title: own.title ?? "", body: own.body, additions: 0, deletions: 0, files: own.files ?? [] };
}

/**
 * The row `number` of `repository`: the world's own, or a foreign one a test seeded.
 * @param world the seeded world, which holds the rows
 * @param repository the repository the row is in, as `owner/name`
 * @param number the row's number
 */
function rowOf(world: FakeRowsWorld, repository: string, number: number | string): FakeRow {
  const key = Number(number);
  return seeded(repository === world.repo ? world.rows.get(key) : world.foreignRows.get(`${repository}#${key}`), `row ${repository}#${key}`);
}

/**
 * The reads of the CI-health liveness: a workflow, its file, its scheduled runs and the report issue's comments.
 * @param world the seeded world the reads answer from
 */
function workflowOperations(world: FakeRowsWorld): Pick<ReadoutsOperations, "workflowDefinitionOf" | "rawFileTextOf" | "scheduledRunsOf" | "reportCommentBodiesOf"> {
  return {
    workflowDefinitionOf: ({ repo: repository, workflow }) => noted(world, `workflowDefinitionOf ${repository} ${workflow}`, () => workflowDefinitionRead(world, repository, workflow)),
    rawFileTextOf: ({ repo: repository, path, ref }) => fileRead(world, repository, ref === undefined ? path : `${path}@${ref}`),
    scheduledRunsOf: ({ repo: repository, workflow, perPage }) => noted(world, `scheduledRunsOf ${repository} ${workflow}`, () => structuredClone(workflowOf(world, { operation: "scheduledRunsOf", repo: repository, workflow }).scheduledRuns.filter((run) => run.event === "schedule").slice(0, perPage)
      .map((run) => ({ ...run, conclusion: run.conclusion ?? null, status: run.status ?? null })))),
    reportCommentBodiesOf: ({ repo: repository, issue, since }) => noted(world, `reportCommentBodiesOf ${repository}#${issue}`, () => {
      refusal(world, "reportCommentBodiesOf", repository);
      return rowOf(world, repository, issue).comments.filter((comment) => since === null || Date.parse(comment.createdAt) >= Date.parse(since)).map((comment) => comment.body);
    }),
  };
}

/**
 * A file the world holds, by its repository and `path`, which names its branch after `@` when one was asked for.
 * @param world the seeded world the read answers from
 * @param repository the repository, as owner and name
 * @param path the file's path, with its branch
 */
function fileRead(world: FakeRowsWorld, repository: string, path: string): string {
  return noted(world, `rawFileTextOf ${repository} ${path}`, () => (refusal(world, "rawFileTextOf", repository), seeded(world.tail.readouts.files.get(`${repository}:${path}`), `file ${path} of ${repository}`)));
}

/**
 * The reads of a repository's history: its releases, and the commits of `main` under a path.
 * @param world the seeded world the reads answer from
 */
function historyOperations(world: FakeRowsWorld): Pick<ReadoutsOperations, "publishedReleasesOf" | "pathCommitsPageOf" | "commitFilesOf" | "commitPullsOf"> {
  const commitOf = (operation: string, repository: string, sha: string): FakeCommit => seeded(historyOf(world, operation, repository).commits.find((commit) => commit.sha === sha), `commit ${sha} of ${repository}`);
  return {
    publishedReleasesOf: ({ repo: repository, window }) => noted(world, `publishedReleasesOf ${repository}`, () => historyOf(world, "publishedReleasesOf", repository).releases.filter((release) => release.draft !== true).slice(0, window)
      .map(({ tag, publishedAt }) => ({ tag, at: publishedAt }))),
    pathCommitsPageOf: ({ repo: repository, path, page, perPage, since }) => noted(world, `pathCommitsPageOf ${repository} ${path} page ${page}`, () => pathCommitsPageRead(world, { repo: repository, path, page, perPage, since })),
    commitFilesOf: ({ repo: repository, sha }) => noted(world, `commitFilesOf ${repository} ${sha}`, () => structuredClone(commitOf("commitFilesOf", repository, sha).files)),
    commitPullsOf: ({ repo: repository, sha }) => noted(world, `commitPullsOf ${repository} ${sha}`, () => structuredClone(commitOf("commitPullsOf", repository, sha).pulls)),
  };
}

function historyOf(world: FakeRowsWorld, operation: string, repository: string): FakeHistory {
  refusal(world, operation, repository);
  return seeded(world.tail.readouts.histories.get(repository), `history of ${repository}`);
}

function pathCommitsPageRead(world: FakeRowsWorld, query: PathCommitsQuery): PathCommit[] {
  const { repo: repository, path, page, perPage, since } = query;
  const listed = historyOf(world, "pathCommitsPageOf", repository).commits.filter((commit) => doesTouch(commit, path) && (since === null || Date.parse(commit.at) >= Date.parse(since)))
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
