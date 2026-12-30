import type { MergeFlow } from "../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import type { AsyncGh, Gh } from "../index.types.ts";
import { aliasesOf, answeredBy, queryOf, readAliased } from "./merge-flow/aliased-read.ts";
import { dataOfAsync, hasFile, orElseAsync, repositoryAnswerOf } from "./merge-flow/answers.ts";
import type { RepositoryAnswer } from "./merge-flow/answers.types.ts";
import { FLOW_FIELDS } from "./merge-flow/flow-fields.ts";

/**
 * Whether a repository can merge a pull request by itself. `merge-flow/` holds the rest of the flow's reading: the workflow files, the merge bot, the listing of an organisation's repositories and the calls they are asked in.
 */

/**
 * WHETHER EACH OF `repositories` CAN MERGE A PULL REQUEST BY ITSELF: it allows auto-merge, and its default branch holds the arm workflow. A repository maps to null for "could not ask": a name that is not `owner/name`, a repository
 * GitHub would not read, and an answer without the setting. Null is never "it has no flow". One call is made for all of them.
 * An approved pull request in a repository with neither flow waits for a person to merge it.
 * @param repositories the repositories, each as `owner/name`
 * @param run the `gh` runner the query goes through
 */
export const readMergeFlows = (repositories: readonly string[], run: Gh): Readonly<Record<string, MergeFlow | null>> => readAliased(repositories, FLOW_FIELDS, { read: flowOf, run });

/**
 * One repository's answer as a merge flow, or null when it says neither whether auto-merge is allowed nor a default branch (a repository GitHub could not read).
 * A repository must allow auto-merge for the arm workflow to do anything.
 * @param answer one repository's GraphQL answer
 */
function flowOf(answer: unknown): MergeFlow | null {
  return mergeFlowIn(repositoryAnswerOf(answer));
}

/** The merge flow `answer` says, or null when a field of it is missing. */
function mergeFlowIn(answer: RepositoryAnswer): MergeFlow | null {
  if (typeof answer.autoMergeAllowed !== "boolean" || typeof answer.isPrivate !== "boolean" || typeof answer.defaultBranchRef?.name !== "string") return null;
  return { autoMerge: answer.autoMergeAllowed, armWorkflow: hasFile(answer.object), defaultBranch: answer.defaultBranchRef.name, private: answer.isPrivate, mergeBot: hasFile(answer.bot) };
}

/**
 * Whether one repository has a merge flow, as {@link readMergeFlows} reads it: null for "could not ask".
 * @param repository the repository as `owner/name`
 * @param run the `gh` runner the query goes through
 */
export const readMergeFlow = (repository: string, run: Gh): MergeFlow | null => readMergeFlows([repository], run)[repository] ?? null;

/**
 * {@link readMergeFlow} without holding the process still (A11-356).
 * @param repository the repository as `owner/name`
 * @param run the async `gh` runner the query goes through
 */
export async function readMergeFlowAsync(repository: string, run: AsyncGh): Promise<MergeFlow | null> {
  const { named, none } = aliasesOf<MergeFlow>([repository]);
  if (named.length === 0) return null;
  return orElseAsync(async () => answeredBy(named, { none, data: await dataOfAsync(run, queryOf(named, FLOW_FIELDS)), read: flowOf })[repository] ?? null, null);
}
