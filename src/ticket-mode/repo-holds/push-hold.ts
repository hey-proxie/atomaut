// @ts-check
/**
 * What the board's push check says about a repository (HEY-109): a refusal holds it, a push that works clears the hold.
 *
 * THE PUSH CHECK ALREADY TRIES TWICE (`PUSH_TRIES`, `pool-push-check.ts`), so one check that fails is a push refused twice. When the words of that failure are an access refusal the repository is held: the next queued run of it would do
 * hours of work and be refused at the end. A timeout or a network failure holds nothing, since it is no evidence the account lost the right to push. A check that passes clears the `push` hold of every checkout it pushed from.
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import { isAccessRefusal } from "../pool-settle/pool-push-check.ts";
import type { PushCheck } from "../pool-settle/pool-push-check.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { holdRepository, holdWords, releaseRepository, releaseSettledPushHolds, settledBy, transferHold } from "./holds.ts";
import { isCloneGone } from "./live-clones.ts";
import type { FailedCheck } from "./push-hold.types.ts";

/**
 * Record what the push check of the run `key` found: the repository it failed in is held when its error is an access refusal, and the repositories it pushed from are released of a `push` hold when it passed. A check with nothing to
 * push from changes nothing.
 *
 * @param context the pool
 * @param key the ticket whose run was checked
 * @param checked what the board's own push came to
 */
export function recordPushCheck(context: PoolContext, key: string, checked: PushCheck): void {
  if ("unchecked" in checked) return;
  if (checked.ok) return releaseAfterPush(context, key, checked.repos);
  if (isAccessRefusal(checked.error)) holdAfterRefusal(context, key, checked);
}

/**
 * Release the `push` and `access` holds of the repositories a push worked in, and say so in the log once for each release.
 *
 * @param context the pool
 * @param key the ticket whose push worked
 * @param repos the checkouts it pushed from
 */
function releaseAfterPush(context: PoolContext, key: string, repos: readonly string[]): void {
  const held = repos.filter((repository) => ["push", "access"].includes(context.store.get().repoHolds?.[repository]?.kind ?? ""));
  if (held.length === 0) return;
  update(context, (queue) => {
    let released = queue;
    for (const repository of held) released = releaseForPush(released, repository, context.now());
    return released;
  });
  log(`${key}: the board's push worked, so ${held.join(", ")} ${held.length === 1 ? "is" : "are"} no longer held`);
}

/**
 * The queue with `repo` released after a push that worked. One held for access and moved stays held as a transfer: the push proves access, not that the clone's origin is current (HEY-392). PURE.
 *
 * @param queue the queue holding the repositories
 * @param repository the clone key
 * @param now the pool's clock
 */
function releaseForPush(queue: Queue, repository: string, now: number): Queue {
  const hold = queue.repoHolds?.[repository];
  const released = releaseRepository(queue, repository);
  if (hold?.kind !== "access" || hold.movedTo === undefined) return released;
  const { configured = repository, movedTo } = hold;
  return holdRepository(released, repository, transferHold(configured, movedTo, now));
}

/**
 * Hold the repository a push was refused in, and say so in the log when the hold is new. A run still working in a clone whose line left the host file holds nothing (HEY-705).
 *
 * @param context the pool
 * @param key the ticket whose check set it
 * @param failed the check that failed, with the checkout it failed in
 */
function holdAfterRefusal(context: PoolContext, key: string, failed: FailedCheck): void {
  if (isCloneGone(context, failed.repo)) return;
  const hold = { kind: "push" as const, reason: withoutRepositoryPrefix(failed), since: context.now(), by: key };
  const standing = context.store.get().repoHolds?.[failed.repo];
  update(context, (queue) => holdRepository(queue, failed.repo, hold));
  if (standing === undefined) log(`${key}: ${holdWords(failed.repo, hold)}`);
}

/**
 * The first line of git's error, without the checkout's name `checkPush` put before it: the card says the repository once. PURE.
 *
 * @param failed the check that failed
 */
function withoutRepositoryPrefix(failed: FailedCheck): string {
  const { error, repo } = failed;
  const said = error.startsWith(`${repo}: `) ? error.slice(repo.length + 2) : error;
  return said.trim().split("\n", 1)[0].trim();
}

/**
 * Release the `push` holds whose ticket is Done or whose pull request merged (HEY-188), and say so in the log once for each repository: a hold the board recorded for a push that a queued or merged pull request, or a fixed token, has since made right. Nothing is
 * written when no hold has settled.
 *
 * @param context the pool
 */
export function releaseSettledHolds(context: PoolContext): void {
  const queue = context.store.get();
  const settled = Object.entries(queue.repoHolds ?? {}).flatMap(([repository, hold]) => {
    const by = settledBy(queue, hold);
    return by === undefined ? [] : `${repository} is no longer held: ${hold.by} ${by === "done" ? "is Done" : "has a pull request that merged"}`;
  });
  if (settled.length === 0) return;
  update(context, releaseSettledPushHolds);
  for (const line of settled) log(line);
}
