// @ts-check
import type { UnqueuedPull, UnqueuedRepository } from "../../plugins/contracts/code-host-unqueued.types.ts";
import { withoutRollUp } from "./queue-jobs.ts";
import { oldEnough } from "./unchecked-head.ts";
import type { PullRouteDependencies as PullRouteDeps } from "./index.types.ts";

/** What `GET /api/pulls/unqueued` answers: every repository of the board, each with the approved pull requests the queue will not or cannot take, or unread. */
export type UnqueuedRead = Readonly<{ repositories: readonly UnqueuedRepository[] }>;

/**
 * `GET /api/pulls/unqueued` (HEY-396): the open pull requests of the board's repositories that are approved and neither armed nor in the merge queue, or whose head has had no check run for over 5 minutes, whoever opened them, with what the queue last did to each. 400 when the code host cannot
 * list them; 503 when the board names no repository (which a reviewer gate that does not load answers too) or the host could not be asked: an unread list is never an empty one.
 * @param deps what the route reads through
 * @param deps.codeHost the code host the pull requests are listed through
 * @param deps.repositories the repositories the board works in
 * @param deps.now the clock a head without checks is aged by
 */
export async function unqueuedRoute({ codeHost, repositories, now }: Pick<PullRouteDeps, "codeHost" | "repositories" | "now">): Promise<[number, unknown]> {
  if (codeHost.readApprovedUnqueued === undefined) return [400, { error: "this instance's code host cannot list the approved pull requests that are not queued (its plugin does not implement readApprovedUnqueued, code host contract 5.6)" }];
  const names = await repositories();
  if (names.length === 0) return [503, { error: "the board names no repositories, so none was read" }];
  const read = await codeHost.readApprovedUnqueued(names);
  if (read === null) return [503, { error: "the code host could not be asked which approved pull requests are not queued" }];
  const at = now();
  return [200, { repositories: read.map((repository) => told(repository, at)) } satisfies UnqueuedRead];
}

/** `repository` as it is told at `now`: a head is unchecked only once old enough, an armed pull request is listed only for that, and the roll-up job is left out. PURE. */
function told(repository: UnqueuedRepository, now: number): UnqueuedRepository {
  const pulls = repository.pulls?.map((pull) => withoutRollUpJob({ ...pull, uncheckedSince: oldEnough(pull.uncheckedSince, now) })).filter(({ armed, uncheckedSince }) => !armed || uncheckedSince !== null);
  return { ...repository, pulls: pulls ?? null };
}

/** `pull` with the roll-up job left out of the jobs that failed. PURE. */
function withoutRollUpJob(pull: UnqueuedPull): UnqueuedPull {
  const jobs = pull.removal?.failedJobs;
  return pull.removal === null || jobs === null || jobs === undefined ? pull : { ...pull, removal: { ...pull.removal, failedJobs: withoutRollUp(jobs, (name) => name) } };
}
