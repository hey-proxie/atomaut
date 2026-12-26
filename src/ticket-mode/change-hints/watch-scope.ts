// @ts-check
/**
 * What a feedback watch of one repository covers (HEY-287): the finished runs with an open pull request there. The repository is the scope, not the pull request, because a red check is judged by comparing the runs' pull requests.
 */
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { findStacks } from "../pool-base-merge/pool-found-stack.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { readEach } from "../pool-settle/pool-reads.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { WithEntry } from "./watch-scope.types.ts";

/**
 * Whether the pull request at `url` is in `repository`, lower-cased.
 * @param url the pull request's address
 * @param repository the repository, lower-cased
 */
export const isPullIn = (url: string, repository: string): boolean => repositorySlugOf(url)?.toLowerCase() === repository;

/**
 * The repositories the open pull requests of `entry` are in, lower-cased.
 * @param entry a finished run
 */
const repositoriesOf = (entry: Entry): readonly string[] => openPulls(entry).flatMap(({ url }) => repositorySlugOf(url)?.toLowerCase() ?? []);

/**
 * Whether the run `entry` has an open pull request in `repository`.
 * @param entry a finished run
 * @param repository the repository, lower-cased
 */
export const isRunIn = (entry: Entry, repository: string): boolean => repositoriesOf(entry).includes(repository);

/**
 * The runs of `finished` whose checks are compared with those of the `asked` runs: every run with an open pull request in a repository one of them has one in. It is the `asked` runs alone unless one of them spans repositories.
 * @param finished the finished runs with a pull request open
 * @param asked the runs the watch answers
 */
export function runsComparedWith(finished: readonly Entry[], asked: readonly Entry[]): readonly Entry[] {
  const repositories = new Set(asked.flatMap(repositoriesOf));
  return finished.filter((entry) => repositoriesOf(entry).some((repository) => repositories.has(repository)));
}

/**
 * The `reads` of the runs that are stacked on no other branch. A stacked one waits for the full watch, which restacks first: without that it would get a plain conflict round when the pull request below it merged.
 * @param context the pool
 * @param reads the runs' reads
 */
export async function unstackedOf<Read extends WithEntry>(context: PoolContext, reads: readonly Read[]): Promise<Read[]> {
  const stacked = await readEach(reads, ({ entry }) => isStacked(context, entry));
  return reads.filter((_read, at) => stacked.at(at) === false);
}

/**
 * Whether a pull request of the run `entry` is stacked, by its record or by the branch it merges into.
 * @param context the pool
 * @param entry the finished run
 */
const isStacked = async (context: PoolContext, entry: Entry): Promise<boolean> => {
  if (entry.stackBase !== undefined || entry.stepBase !== undefined) return true;
  const stacks = await findStacks(context, entry);
  return stacks.members.length > 0;
};
