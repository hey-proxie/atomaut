// @ts-check
/**
 * What a feedback watch of one repository covers (HEY-287): the finished runs with an open pull request there. The repository is the scope, not the pull request, because a red check is judged by comparing the runs' pull requests.
 */
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { findStacks } from "../pool-found-stack.ts";
import type { PoolContext } from "../pool-context.ts";
import { readEach } from "../pool-reads.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/**
 * Whether the pull request at `url` is in `repository`, lower-cased.
 * @param url the pull request's address
 * @param repository the repository, lower-cased
 */
export const isPullIn = (url: string, repository: string): boolean => repositorySlugOf(url)?.toLowerCase() === repository;

/**
 * The runs of `finished` with an open pull request in `repository`.
 * @param finished the finished runs with a pull request open
 * @param repository the repository, lower-cased
 */
export const runsIn = (finished: readonly Entry[], repository: string): readonly Entry[] => finished.filter((entry) => openPulls(entry).some(({ url }) => isPullIn(url, repository)));

/**
 * The runs of `finished` whose checks are compared with those of the `asked` runs: every run with an open pull request in a repository one of them has one in. It is the `asked` runs alone unless one of them spans repositories.
 * @param finished the finished runs with a pull request open
 * @param asked the runs the watch answers
 */
export function runsComparedWith(finished: readonly Entry[], asked: readonly Entry[]): readonly Entry[] {
  const repositories = new Set(asked.flatMap((entry) => openPulls(entry).flatMap(({ url }) => repositorySlugOf(url)?.toLowerCase() ?? [])));
  return finished.filter((entry) => openPulls(entry).some(({ url }) => repositorySlugOf(url) !== null && repositories.has(repositorySlugOf(url)!.toLowerCase())));
}

/**
 * The `reads` of the runs that are stacked on no other branch. A stacked one waits for the full watch, which restacks first: without that it would get a plain conflict round when the pull request below it merged.
 * @param ctx the pool
 * @param reads the runs' reads
 */
export async function unstackedOf<Read extends Readonly<{ entry: Entry }>>(ctx: PoolContext, reads: readonly Read[]): Promise<Read[]> {
  const stacked = await readEach(reads, ({ entry }) => isStacked(ctx, entry));
  return reads.filter((_read, at) => !stacked[at]);
}

/**
 * Whether a pull request of the run `entry` is stacked, by its record or by the branch it merges into.
 * @param ctx the pool
 * @param entry the finished run
 */
const isStacked = async (ctx: PoolContext, entry: Entry): Promise<boolean> => entry.stackBase !== undefined || entry.stepBase !== undefined || (await findStacks(ctx, entry)).members.length > 0;
