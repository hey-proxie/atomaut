/**
 * The open pull requests that are approved, not in the merge queue, and either not armed or with no check run on their head, of several repositories in ONE GraphQL call, each with what the queue last did to it (contract 5.6, HEY-396).
 */
import type { UnqueuedPull, UnqueuedRemoval, UnqueuedRepository } from "../../../../src/plugins/contracts/code-host-unqueued.types.ts";
import { GhFailureError } from "../../gh.ts";
import type { AsyncGh } from "../../index.types.ts";
import { presentFields } from "../../present-fields.ts";
import type { CheckContextNode, RollupNode, TimelineNode } from "../pull-node.types.ts";
import { isApproved, uncheckedSinceOf } from "./head-checks.ts";
import type { UnqueuedData, UnqueuedNode, UnqueuedRepositoryNode } from "./index.types.ts";
import { removalOf } from "./removal.ts";

/** The most open pull requests read of one repository, newest first: GraphQL's page. */
const PAGE = 100;

/** The most nodes one query may ask for, under GitHub's limit of 500,000, and about what one pull request costs of them: its labels, reviews and the queue run's checks. */
const NODE_BUDGET = 450_000;
const NODES_PER_PULL = 200;

/** The most open pull requests read of each of `repositories` repositories, so that one query holds them all. PURE. */
const pageFor = (repositories: number): number => Math.max(1, Math.min(PAGE, Math.floor(NODE_BUDGET / (NODES_PER_PULL * repositories))));

const HOLD_PREFIX = "hold:";

/** The conclusions of a check run and the states of a commit status that are a failure. */
const FAILED_CHECKS: ReadonlySet<unknown> = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE"]);
const FAILED_STATUSES: ReadonlySet<unknown> = new Set(["FAILURE", "ERROR"]);

const REPOSITORY_NAME = /^[\w.-]+\/[\w.-]+$/;

const PULL_FIELDS = `
  number url title isDraft headRefOid reviewDecision
  autoMergeRequest { enabledAt } mergeQueueEntry { state }
  author { login }
  labels(first: 50) { nodes { name } }
  latestOpinionatedReviews(first: 30) { nodes { state commit { oid } } }
  commits(last: 1) { nodes { commit { oid committedDate statusCheckRollup { state } } } }
  removals: timelineItems(last: 1, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT]) { nodes {
    ... on RemovedFromMergeQueueEvent { createdAt reason actor { login } beforeCommit { oid statusCheckRollup { contexts(first: 100) { pageInfo { hasNextPage } nodes {
      __typename ... on CheckRun { name conclusion } ... on StatusContext { context state }
    } } } } }
  } }
  since: timelineItems(last: 1, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) { nodes { __typename ... on HeadRefForcePushedEvent { createdAt } } }`;

/**
 * Each of `repositories` with its approved, unarmed, unqueued pull requests, or `pulls: null` for one that could not be read. Null when no answer could be read at all. A name that is not `owner/name` is not asked and is unread.
 * @param repositories the repositories, each `owner/name`
 * @param gh runs a `gh` call and resolves to its text
 */
export async function readApprovedUnqueued(repositories: readonly string[], gh: AsyncGh): Promise<readonly UnqueuedRepository[] | null> {
  const asked = repositories.filter((name) => REPOSITORY_NAME.test(name));
  const data = asked.length === 0 ? {} : await answerOf(unqueuedArguments(asked), gh);
  if (data === null) return null;
  const limit = pageFor(asked.length);
  return repositories.map((repository) => ({ ...repositoryOf(repository, data[`r${asked.indexOf(repository)}`] ?? null), limit }));
}

/**
 * The query over `names` (each `owner/name`): one alias `r<at>` a repository, its owner and name as the variables `o<at>` and `n<at>`, never spliced into the query. PURE.
 * @param names the repositories asked
 */
export function unqueuedArguments(names: readonly string[]): string[] {
  const variables = names.map((_, at) => `$o${at}: String!, $n${at}: String!`).join(", ");
  const repositories = names.map((_, at) => `r${at}: repository(owner: $o${at}, name: $n${at}) { pullRequests(states: OPEN, first: ${pageFor(names.length)}, orderBy: {field: CREATED_AT, direction: DESC}) { pageInfo { hasNextPage } nodes {${PULL_FIELDS}\n  } } }`);
  const fields = names.flatMap((name, at) => {
    const [owner, repository] = name.split("/", 2);
    return ["-f", `o${at}=${owner}`, "-f", `n${at}=${repository}`];
  });
  return ["api", "graphql", "-f", `query=query(${variables}) {\n${repositories.join("\n")}\n}`, ...fields];
}

/**
 * The `data` of the answer to `arguments_`, or null. A repository GitHub cannot resolve is `null` beside the others' data while `gh` exits 1, so a failed call's printed answer is read too.
 * @param arguments_ the `gh` arguments of the query
 * @param gh runs a `gh` call and resolves to its text
 */
async function answerOf(arguments_: string[], gh: AsyncGh): Promise<UnqueuedData | null> {
  try {
    return dataOf(await gh(arguments_));
  } catch (error) {
    return error instanceof GhFailureError ? dataOf(error.stdout) : null;
  }
}

/** The `data` object of a GraphQL answer's `text`, or null when it is not one. PURE. */
function dataOf(text: string): UnqueuedData | null {
  try {
    const data: UnqueuedData | null | string = JSON.parse(text)?.data ?? null;
    return typeof data === "object" && data !== null ? data : null;
  } catch {
    return null;
  }
}

/** The answer for one `repository` from its `node` of the data. PURE. */
function repositoryOf(repository: string, node: UnqueuedRepositoryNode | null): UnqueuedRepository {
  const list = node?.pullRequests;
  if (!Array.isArray(list?.nodes)) return { repository, pulls: null, complete: false };
  return { repository, pulls: list.nodes.filter(isApprovedOutOfQueue).map((pull) => pullOf(repository, pull)).filter(({ armed, uncheckedSince }) => !armed || uncheckedSince !== null), complete: list.pageInfo?.hasNextPage === false };
}

/** Whether `pull` is approved and not in the merge queue. PURE. */
const isApprovedOutOfQueue = (pull: UnqueuedNode): boolean => pull.mergeQueueEntry === null && isApproved(pull.reviewDecision, pull.headRefOid, pull.latestOpinionatedReviews?.nodes ?? []);

/** One `pull` request of `repository` as the contract words it. PURE. */
function pullOf(repository: string, pull: UnqueuedNode): UnqueuedPull {
  const labels = pull.labels?.nodes ?? [];
  return {
    url: pull.url, repository, number: pull.number, title: pull.title, author: pull.author?.login ?? "", draft: pull.isDraft === true, head: pull.headRefOid, armed: pull.autoMergeRequest !== null,
    uncheckedSince: uncheckedSinceOf(pull.headRefOid, pull.commits?.nodes?.[0]?.commit, pull.since?.nodes?.[0]?.createdAt),
    holds: labels.map(({ name }) => String(name)).filter((name) => name.startsWith(HOLD_PREFIX)),
    removal: unqueuedRemovalOf(pull),
  };
}

/** The last removal of `pull` with the jobs that failed on the merge group's commit, or null when it has none. The head moved when the newest of removals, commits and force pushes is not a removal. PURE. */
function unqueuedRemovalOf(pull: UnqueuedNode): UnqueuedRemoval | null {
  const first = pull.removals?.nodes?.[0];
  if (first === undefined) return null;
  const event = presentFields<TimelineNode>(first);
  const removal = removalOf(event, { headMoved: pull.since?.nodes?.[0]?.__typename !== "RemovedFromMergeQueueEvent" });
  return removal === null ? null : { ...removal, failedJobs: failedJobsOf(event.beforeCommit?.statusCheckRollup ?? null) };
}

/** The names of the failed checks of a merge group commit's `rollup`, or null when it was not given, or was cut short with no failure on its first page. PURE. */
function failedJobsOf(rollup: RollupNode | null): string[] | null {
  const contexts = rollup?.contexts;
  if (!Array.isArray(contexts?.nodes)) return null;
  const failed = contexts.nodes.map((node) => presentFields<CheckContextNode>(node)).filter((check) => FAILED_CHECKS.has(check.conclusion) || FAILED_STATUSES.has(check.state)).map((check) => String(check.name ?? check.context));
  return failed.length === 0 && contexts.pageInfo?.hasNextPage !== false ? null : [...new Set(failed)];
}
