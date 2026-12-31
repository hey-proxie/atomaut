import { GhFailureError } from "../../gh.ts";
import type { AsyncGh, Gh } from "../../index.types.ts";
import { presentFields } from "../../present-fields.ts";
import type { AsyncAttempt, Attempt, RepositoryAnswer, RepositoryParts } from "./answers.types.ts";

export const hasFile = (file: unknown): boolean => file !== null && typeof file === "object";

/** `answer` as a repository's answer: one that is no object says nothing. */
export const repositoryAnswerOf = (answer: unknown): RepositoryAnswer => (typeof answer === "object" && answer !== null ? presentFields<RepositoryAnswer>(answer) : {});

/**
 * The owner and name of a repository written `owner/name`, or null for any other text (which also keeps a quote out of the query).
 * @param repository the text to split, such as `owner/name`
 */
export function repositoryOf(repository: string): RepositoryParts | null {
  const match = /^([^/\s"\\]+)\/([^/\s"\\]+)$/.exec(repository);
  return match === null ? null : { owner: match[1], name: match[2] };
}

/** What `attempt` returns, or `fallback` when it throws. */
export function orElse<T>(attempt: Attempt<T>, fallback: T): T {
  try {
    return attempt();
  } catch {
    return fallback;
  }
}

/** {@link orElse} for an `attempt` that is awaited here, so a rejection is caught as a throw is, with the same `fallback`. */
export async function orElseAsync<T>(attempt: AsyncAttempt<T>, fallback: T): Promise<T> {
  try {
    return await attempt();
  } catch {
    return fallback;
  }
}

/**
 * The answer's `data`, from the text `gh` printed: a repository GitHub could not read makes `gh` exit non-zero WITH the rest of the answer, so a failure that printed an answer is read too. Null when there is none.
 * @param run the `gh` runner the query goes through
 * @param query the GraphQL query to run
 */
export function dataOf(run: Gh, query: string): Record<string, unknown> | null {
  return dataIn(answerText(run, query));
}

/**
 * The answer's `data`, from the text `gh` printed, or null when it holds none.
 * @param text what `gh` printed as the GraphQL answer
 */
function dataIn(text: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(text)?.data;
    return data !== null && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** What `run` printed for `query`: a failure of `gh` that printed an answer is that answer, and any other failure is thrown. */
function answerText(run: Gh, query: string): string {
  try {
    return run(["api", "graphql", "-f", `query=${query}`]);
  } catch (error) {
    if (!(error instanceof GhFailureError)) throw error;
    return error.stdout;
  }
}

/**
 * {@link dataOf} without holding the process still (A11-356).
 * @param run the async `gh` runner the query goes through
 * @param query the GraphQL query to run
 */
export async function dataOfAsync(run: AsyncGh, query: string): Promise<Record<string, unknown> | null> {
  return dataIn(await answerTextAsync(run, query));
}

/** {@link answerText} without holding the process still: what `run` printed for `query`. */
async function answerTextAsync(run: AsyncGh, query: string): Promise<string> {
  try {
    return await run(["api", "graphql", "-f", `query=${query}`]);
  } catch (error) {
    if (!(error instanceof GhFailureError)) throw error;
    return error.stdout;
  }
}
