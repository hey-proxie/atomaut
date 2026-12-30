import type { AliasedRead, AliasesOf, AnsweredBy, NamedRepositoryKey } from "./aliased-read.types.ts";
import { dataOf, orElse, repositoryOf } from "./answers.ts";
import type { RepositoryParts } from "./answers.types.ts";

/**
 * The query for the repositories: an alias `r<n>` each, asked `fields`.
 * One call answers for any number of repositories, since doctor's checks run under a time limit and thirteen repositories at two REST reads each do not fit it.
 * @param repositories the repositories to ask, each with its `owner` and `name`
 * @param fields the fields asked of each repository
 */
export const queryOf = (repositories: readonly RepositoryParts[], fields: string): string => `query { ${repositories.map(({ owner, name }, n) =>
  `r${n}: repository(owner: "${owner}", name: "${name}") { ${fields} }`).join(" ")} }`;

/**
 * Each of `repositories` asked `fields` in one call, an alias each, and its answer read by `read`. A repository maps to null for "could not ask": a name that is not `owner/name` (never put in a query), a repository
 * GitHub would not read, an answer `read` refuses, and every one of them when the call fails.
 * @param repositories the repositories, each as `owner/name`
 * @param fields the fields asked of each repository
 * @param options the reader of one repository's answer and the `gh` runner the query goes through, each named below
 * @param options.read turns one repository's answer into its value, or null when it refuses it
 * @param options.run the `gh` runner the query goes through
 */
export function readAliased<T>(repositories: readonly string[], fields: string, { read, run }: AliasedRead<T>): Readonly<Record<string, T | null>> {
  const { named, none } = aliasesOf<T>(repositories);
  if (named.length === 0) return none;
  return orElse(() => answeredBy(named, { none, data: dataOf(run, queryOf(named, fields)), read }), none);
}

/** The repositories that are `owner/name`, with the parts, and the answer of each of `repositories` before any is read: null. */
export function aliasesOf<T>(repositories: readonly string[]): AliasesOf<T> {
  const named = repositories.flatMap((repository) => {
    const parsed = repositoryOf(repository);
    return parsed === null ? [] : { repository, ...parsed };
  });
  return { named, none: Object.fromEntries(repositories.map((repository): [string, T | null] => [repository, null])) };
}

/**
 * Each named repository's alias in `data`, read by `read`; every repository is null where the call gave no `data`.
 * @param named the repositories that are `owner/name`, with their parts
 * @param options the answer and the readers, each named below
 * @param options.none every repository, each null
 * @param options.data the answer's `data`, or null when there is none
 * @param options.read turns one repository's answer into its value, or null when it refuses it
 */
export function answeredBy<T>(named: readonly NamedRepositoryKey[], { none, data, read }: AnsweredBy<T>): Readonly<Record<string, T | null>> {
  return data === null ? none : { ...none, ...Object.fromEntries(named.map(({ repository }, n): [string, T | null] => [repository, read(data[`r${n}`])])) };
}
