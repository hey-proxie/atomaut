import type { AsyncGh, Gh } from "../../index.types.ts";
import { aliasesOf, answeredBy, queryOf, readAliased } from "./aliased-read.ts";
import { dataOfAsync, hasFile, orElseAsync, repositoryAnswerOf } from "./answers.ts";
import type { RepositoryAnswer } from "./answers.types.ts";
import { FLOW_FIELDS } from "./flow-fields.ts";
import type { ArchivedFlow, ListedRepository, RepositoryFlow, RuleNode } from "./listed-repositories.types.ts";

/** The check every merge flow requires: the arm workflow's ruleset and the merge bot both merge on it. */
const GATE = "gate";

/** The query's selection of a repository's rulesets, with each rule's type and the checks a status-check rule requires. Rulesets the organisation applies to it are included, as GitHub enforces them too. GitHub charges a listing by these sizes (11 points a page at 10 and 20; 51 at 50 and 50). */
const RULESETS = "rulesets(first: 10) { nodes { enforcement rules(first: 20) { nodes { type parameters { ... on RequiredStatusChecksParameters { requiredStatusChecks { context } } } } } } }";

/** What the row asks of each repository: {@link FLOW_FIELDS}, its name and whether it is archived, and its rulesets. */
export const REPOSITORY_FIELDS = `name isArchived ${FLOW_FIELDS} ${RULESETS}`;

/**
 * The rules of a repository's ACTIVE rulesets (one in evaluate mode or disabled enforces nothing).
 * @param answer one repository's GraphQL answer
 */
const activeRulesOf = (answer: RepositoryAnswer): RuleNode[] => (Array.isArray(answer.rulesets?.nodes) ? answer.rulesets.nodes : [])
  .filter((ruleset) => ruleset?.enforcement === "ACTIVE")
  .flatMap((ruleset) => (Array.isArray(ruleset.rules?.nodes) ? ruleset.rules.nodes : []));

/**
 * Whether an active rule requires the `gate` check.
 * @param rules the active rules of a repository
 */
const requiresGate = (rules: readonly RuleNode[]): boolean => rules.some((rule) => rule?.type === "REQUIRED_STATUS_CHECKS"
  && Array.isArray(rule.parameters?.requiredStatusChecks) && rule.parameters.requiredStatusChecks.some((check) => check?.context === GATE));

/**
 * What {@link readRepositoryFlows} makes of the answers `read` by name: each repository's listing, or null.
 * @param repositories the repositories, each as `owner/name`
 * @param read each repository's answer, or null where it has none
 */
const listedByName = (repositories: readonly string[], read: Readonly<Record<string, ArchivedFlow | null>>): Readonly<Record<string, ListedRepository | null>> =>
  Object.fromEntries(repositories.map((repository) => {
    const answer = read[repository] ?? null;
    return [repository, answer === null ? null : { repository, ...answer }];
  }));

/**
 * {@link readOrganisationFlows}'s reading of each of `repositories` by name (`owner/name`), for an owner that is not an organisation: one call for all, and null for a repository that could not be read.
 * @param repositories the repositories, each as `owner/name`
 * @param run the `gh` runner the query goes through
 */
export function readRepositoryFlows(repositories: readonly string[], run: Gh): Readonly<Record<string, ListedRepository | null>> {
  return listedByName(repositories, readAliased(repositories, REPOSITORY_FIELDS, { read: archivedFlowOf, run }));
}

/**
 * One repository's answer as {@link REPOSITORY_FIELDS} asked it, with whether it is archived, or null when it says neither the setting nor whether it is private.
 * @param answer one repository's GraphQL answer
 */
function archivedFlowOf(answer: unknown): ArchivedFlow | null {
  return archivedFlowIn(repositoryAnswerOf(answer));
}

/** The flow `answer` says with whether the repository is archived, or null when it says no flow. */
function archivedFlowIn(answer: RepositoryAnswer): ArchivedFlow | null {
  const flow = repositoryFlowOf(answer);
  return flow === null ? null : { archived: answer.isArchived === true, flow };
}

/**
 * One repository's answer as {@link REPOSITORY_FIELDS} asked it, or null when it says neither the setting nor whether it is private. An empty repository has no default branch, and is read with none, not as unread.
 * @param answer one repository's GraphQL answer
 */
export function repositoryFlowOf(answer: RepositoryAnswer): RepositoryFlow | null {
  if (typeof answer.autoMergeAllowed !== "boolean" || typeof answer.isPrivate !== "boolean") return null;
  const rules = activeRulesOf(answer);
  return {
    autoMerge: answer.autoMergeAllowed, armWorkflow: hasFile(answer.object), defaultBranch: typeof answer.defaultBranchRef?.name === "string" ? answer.defaultBranchRef.name : "", private: answer.isPrivate,
    mergeBot: hasFile(answer.bot), mergeQueue: rules.some((rule) => rule?.type === "MERGE_QUEUE"), gateRequired: requiresGate(rules),
  };
}

/**
 * {@link readRepositoryFlows} without holding the process still (A11-395).
 * @param repositories the repositories, each as `owner/name`
 * @param run the async `gh` runner the query goes through
 */
export async function readRepositoryFlowsAsync(repositories: readonly string[], run: AsyncGh): Promise<Readonly<Record<string, ListedRepository | null>>> {
  const { named, none } = aliasesOf<ArchivedFlow>(repositories);
  if (named.length === 0) return listedByName(repositories, none);
  const fallback = listedByName(repositories, none);
  return orElseAsync(async () => {
    const data = await dataOfAsync(run, queryOf(named, REPOSITORY_FIELDS));
    return listedByName(repositories, answeredBy(named, { none, data, read: archivedFlowOf }));
  }, fallback);
}
