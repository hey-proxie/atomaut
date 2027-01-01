// @ts-check
import { attemptAsync } from "../../lib/attempt.ts";
import type { UnqueuedPull, UnqueuedRepository } from "../../plugins/contracts/code-host-unqueued.types.ts";
import type { QueueReturns } from "../queue-returns/queue-returns.types.ts";
import { loadQueueReturns } from "../queue-returns/store.ts";
import { toldOfReturn } from "../queue-returns/told.ts";
import type { PullRouteDependencies } from "./index.types.ts";
import { oldEnough } from "./unchecked-head.ts";
import type { ToldPull, ToldRepository, UnqueuedRead } from "./unqueued-route.types.ts";
import { withoutRollUp } from "./without-roll-up.ts";

/**
 * `GET /api/pulls/unqueued` (HEY-396): the open pull requests of the board's repositories that are approved and neither armed nor in the merge queue, or whose head has had no check run for over 5 minutes, whoever opened them, with what the queue last did to each. 400 when the code host cannot
 * list them; 503 when the board names no repository (which a reviewer gate that does not load answers too) or the host could not be asked: an unread list is never an empty one.
 * @param deps what the route reads through
 * @param deps.codeHost the code host the pull requests are listed through
 * @param deps.repositories the repositories the board works in
 * @param deps.now the clock a head without checks is aged by
 * @param deps.stateDir the board's state directory, where what was judged of the removals is read (HEY-545)
 */
export async function unqueuedRoute({ codeHost, repositories, now, stateDir }: Pick<PullRouteDependencies, "codeHost" | "repositories" | "now" | "stateDir">): Promise<[number, unknown]> {
  if (codeHost.readApprovedUnqueued === undefined) return [400, { error: "this instance's code host cannot list the approved pull requests that are not queued (its plugin does not implement readApprovedUnqueued, code host contract 5.6)" }];
  const names = await repositories();
  if (names.length === 0) return [503, { error: "the board names no repositories, so none was read" }];
  const read = await codeHost.readApprovedUnqueued(names);
  if (read === null) return [503, { error: "the code host could not be asked which approved pull requests are not queued" }];
  const at = now();
  const returns = await returnsIn(stateDir);
  return [200, { repositories: read.map((repository) => withUnstarted(told(repository, at), returns, at)) } satisfies UnqueuedRead];
}

/** What the board judged of the removals, as `stateDirectory` holds it; none when it cannot be read: the list then keeps the code host's own words. */
async function returnsIn(stateDirectory: string | undefined): Promise<QueueReturns> {
  if (stateDirectory === undefined) return {};
  const read = await attemptAsync(() => loadQueueReturns(stateDirectory));
  return read.ok ? read.value : {};
}

/** `repository` with, on each pull request whose removal was for jobs GitHub could not start, what the board says of it at `now` by `returns` (HEY-545). PURE. */
function withUnstarted(repository: UnqueuedRepository, returns: QueueReturns, now: number): ToldRepository {
  return { ...repository, pulls: repository.pulls?.map((pull) => saidOf(pull, returns, now)) ?? null };
}

/** `pull` with the words at `now` of the entry of `returns` that is about this very removal at this very head. PURE. */
function saidOf(pull: UnqueuedPull, returns: QueueReturns, now: number): ToldPull {
  const kept = returns[pull.url];
  if (kept === undefined || !isOfRemoval(kept, pull)) return pull;
  const unstarted = toldOfReturn(kept, now);
  return unstarted === null ? pull : { ...pull, unstarted };
}

/** `repository` as it is told at `now`: a head is unchecked only once old enough, an armed pull request is listed only for that, and the roll-up job is left out. PURE. */
function told(repository: UnqueuedRepository, now: number): UnqueuedRepository {
  const pulls = repository.pulls?.map((pull) => withoutRollUpJob({ ...pull, uncheckedSince: oldEnough(pull.uncheckedSince ?? null, now) })).filter(({ armed, uncheckedSince }) => !armed || uncheckedSince !== null);
  return { ...repository, pulls: pulls ?? null };
}

/** `pull` with the roll-up job left out of the jobs that failed. PURE. */
function withoutRollUpJob(pull: UnqueuedPull): UnqueuedPull {
  const jobs = pull.removal?.failedJobs;
  return jobs === null || jobs === undefined || pull.removal === null ? pull : { ...pull, removal: { ...pull.removal, failedJobs: withoutRollUp(jobs, (name) => name) } };
}

/** Whether the entry `kept` is about the removal a pull request lists (`removal`) at the `head` it lists. PURE. */
const isOfRemoval = (kept: QueueReturns[string], { head, removal }: UnqueuedPull): boolean => removal !== null && kept.head === head && kept.at === Date.parse(removal.at);
