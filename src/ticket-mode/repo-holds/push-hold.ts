// @ts-check
/**
 * What the board's push check says about a repository (HEY-109): a refusal holds it, a push that works clears the hold.
 *
 * THE PUSH CHECK ALREADY TRIES TWICE (`PUSH_TRIES`, `pool-push-check.ts`), so one check that fails is a push refused twice. When the words of that failure are an access refusal the repository is held: the next queued run of it would do
 * hours of work and be refused at the end. A timeout or a network failure holds nothing, since it is no evidence the account lost the right to push. A check that passes clears the `push` hold of every checkout it pushed from.
 */
import { log, update } from "../pool-state.ts";
import type { PoolContext } from "../pool-context.ts";
import { isAccessRefusal, type PushCheck } from "../pool-push-check.ts";
import { holdRepo, holdWords, releaseRepos } from "./holds.ts";

type FailedCheck = Extract<PushCheck, { ok: false }>;

/**
 * Record what the push check of the run `key` found: the repository it failed in is held when its error is an access refusal, and the repositories it pushed from are released of a `push` hold when it passed. A check with nothing to
 * push from changes nothing.
 *
 * @param ctx the pool
 * @param key the ticket whose run was checked
 * @param checked what the board's own push came to
 */
export function recordPushCheck(ctx: PoolContext, key: string, checked: PushCheck): void {
  if ("unchecked" in checked) return;
  if (checked.ok) return releaseAfterPush(ctx, key, checked.repos);
  if (isAccessRefusal(checked.error)) holdAfterRefusal(ctx, key, checked);
}

/**
 * Release the `push` holds of the repositories a push worked in, and say so in the log once for each release.
 *
 * @param ctx the pool
 * @param key the ticket whose push worked
 * @param repos the checkouts it pushed from
 */
function releaseAfterPush(ctx: PoolContext, key: string, repos: readonly string[]): void {
  const held = repos.filter((repo) => ctx.store.get().repoHolds?.[repo]?.kind === "push");
  if (held.length === 0) return;
  update(ctx, (queue) => releaseRepos(queue, held, "push"));
  log(`${key}: the board's push worked, so ${held.join(", ")} ${held.length === 1 ? "is" : "are"} no longer held`);
}

/**
 * Hold the repository a push was refused in, and say so in the log when the hold is new.
 *
 * @param ctx the pool
 * @param key the ticket whose check set it
 * @param failed the check that failed, with the checkout it failed in
 */
function holdAfterRefusal(ctx: PoolContext, key: string, failed: FailedCheck): void {
  const hold = { kind: "push" as const, reason: withoutRepoPrefix(failed), since: ctx.now(), by: key };
  const standing = ctx.store.get().repoHolds?.[failed.repo];
  update(ctx, (queue) => holdRepo(queue, failed.repo, hold));
  if (standing === undefined) log(`${key}: ${holdWords(failed.repo, hold)}`);
}

/**
 * The first line of git's error, without the checkout's name `checkPush` put before it: the card says the repository once. PURE.
 *
 * @param failed the check that failed
 */
function withoutRepoPrefix(failed: FailedCheck): string {
  const { error, repo } = failed;
  const said = error.startsWith(`${repo}: `) ? error.slice(repo.length + 2) : error;
  return said.trim().split("\n")[0].trim();
}
