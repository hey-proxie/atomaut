import type { AsyncGh, Gh } from "../../index.types.ts";
import { dataOf, dataOfAsync, hasFile, orElse, orElseAsync, repositoryAnswerOf, repositoryOf } from "./answers.ts";
import type { RepositoryParts } from "./answers.types.ts";
import type { HeadBotReply, PullMergeBotFlow } from "./merge-bot.types.ts";
import { MERGE_BOT_FILE, MERGE_BOT_WORKFLOW_PATH } from "./workflow-files.ts";

/** The check the merge bot merges on (`.github/workflows/merge-bot.yml`'s `gate` job): in a repository whose flow is the merge bot, the one check the board waits on (A11-341). */
export const MERGE_BOT_GATE = "gate";

/** The query's selection of the merge bot's file on pull request `number`'s head (`refs/pull/<n>/head`, which GitHub keeps for a fork's pull request too): null where the head does not hold it, as it does not when the pull request deletes it. */
const headMergeBotFile = (number: number): string => `headBot: object(expression: "refs/pull/${number}/head:${MERGE_BOT_WORKFLOW_PATH}") { __typename }`;

/** The fields that say whether a repository is private and holds the merge bot, on its default branch or on the head of pull request `number` (A11-344); a query asks them and {@link isMergeBotFlowAnswer} reads the answer. */
export const mergeBotFields = (number: number): string => `isPrivate ${MERGE_BOT_FILE} ${headMergeBotFile(number)}`;

/**
 * Whether a repository's merge flow is the merge bot, for a pull request: it is private, which GitHub Free offers no ruleset or merge queue, and the bot is on its default branch (A11-291) or on the pull request's head
 * (`headBot`, A11-344). The pull request that adds the bot is the first one it covers: the default branch holds nothing until that pull request merges.
 * @param flow whether the repository is private and holds the bot, and whether the head of the pull request does
 */
export const isMergeBotFlow = (flow: PullMergeBotFlow): boolean => flow.private && (flow.mergeBot || flow.headBot === true);

/** {@link isMergeBotFlow}, read off `answer`, a GraphQL `repository` answer that asked for {@link mergeBotFields}: false when the answer does not say. */
export const isMergeBotFlowAnswer = (answer: unknown): boolean => {
  const repository = repositoryAnswerOf(answer);
  return isMergeBotFlow({ private: repository.isPrivate === true, mergeBot: hasFile(repository.bot), headBot: hasFile(repository.headBot) });
};

/** The query that asks whether pull request `number` of `parsed` holds the merge bot on its head. */
const headBotQuery = (parsed: RepositoryParts, number: number): string => `query { r0: repository(owner: "${parsed.owner}", name: "${parsed.name}") { ${headMergeBotFile(number)} } }`;

const hasHeadBot = (data: Record<string, unknown> | null): boolean => hasFile(((data?.r0 ?? null) as HeadBotReply | null)?.headBot);

/**
 * Whether pull request `number` of `repository` (`owner/name`) holds the merge bot on its head: false when it does not, and when GitHub does not say (which is read as a head without the bot, so every check counts as before).
 * @param repository the repository as `owner/name`
 * @param number the pull request's number
 * @param run the `gh` runner the query goes through
 */
export function hasHeadMergeBot(repository: string, number: number, run: Gh): boolean {
  const parsed = repositoryOf(repository);
  if (parsed === null) return false;
  return orElse(() => hasHeadBot(dataOf(run, headBotQuery(parsed, number))), false);
}

/**
 * {@link hasHeadMergeBot} without holding the process still (A11-356).
 * @param repository the repository as `owner/name`
 * @param number the pull request's number
 * @param run the async `gh` runner the query goes through
 */
export async function hasHeadMergeBotAsync(repository: string, number: number, run: AsyncGh): Promise<boolean> {
  const parsed = repositoryOf(repository);
  if (parsed === null) return false;
  return orElseAsync(async () => hasHeadBot(await dataOfAsync(run, headBotQuery(parsed, number))), false);
}
