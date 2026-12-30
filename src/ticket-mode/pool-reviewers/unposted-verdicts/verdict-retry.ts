// @ts-check
/** The retry scheduled for a head the pool gave up on (A11-485). */
import { keepingHold } from "../../paperwork/holds.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { splitHeadKey } from "../../reviewer-port/reviewer-port.ts";
import { rememberReviewers } from "../reviewer-start-attempts/memory-file.ts";
import type { VerdictCycle } from "../unposted-verdicts.types.ts";
import { ownerOf } from "./verdict-cycles.ts";
import { MAX_REPOST_ATTEMPTS, unpostedLine,VERDICT_RETRY_MS } from "./verdict-lines.ts";
import type { RestoreRetryRequest, RetryAtPart, VerdictRetryRequest } from "./verdict-retry.types.ts";

/**
 * A head the pool `context` gave up on in `cycle` (A11-485): before its retry time the line says when it is; from then, while the pull request is open, the cycle starts again with a fresh reviewer, its attempts counted from none, so it has its own fresh start and its own
 * reposts. Recorded BEFORE the start, as every start is. A refused start is scheduled again, and is not counted as herdr's refusal of the head (`counts: false`): two refused retries must not hand the head to a person.
 * A pull request GitHub shows merged or closed owes no verdict, and nothing is said; its memory is forgotten when it is retired. While the reviewer still works, or the pull request cannot be read, the line and its retry time stay,
 * so a retry that stays overdue is still seen by the `unrouted-human-wait` signal. A retry the pool finds it owes nothing after all, looking again right before the start (A11-519), starts nothing: a review posted meanwhile ends
 * the head's record, and anything else keeps the retry as it stood, looked at again on the next sweep. The verdict file the head has does not stop it: that file was given up on, and the fresh reviewer writes its own.
 * @param context the pool
 * @param cycle the cycle of attempts at the head's verdict
 * @param given the reason the pool gave up, and when the fresh reviewer is due
 * @param given.reason why the pool gave up on the verdict
 * @param given.retryAt when the fresh reviewer is due, in milliseconds
 */
export async function retryVerdict(context: PoolContext, cycle: VerdictCycle, { reason, retryAt }: RetryAtPart): Promise<string | null> {
  const { port, url, state } = cycle;
  if (context.now() < retryAt) return unpostedLine(reason, retryAt);
  if (await port.settled({ pr: url, head: state.head }) === "working") return unpostedLine(reason, retryAt);
  const pull = await context.codeHost.readPullState(url);
  if (pull === null) return unpostedLine(reason, retryAt);
  if (pull !== "OPEN") return null;
  return startRetryOf(context, cycle, { reason, retryAt });
}

async function startRetryOf(context: PoolContext, cycle: VerdictCycle, { reason, retryAt }: RetryAtPart): Promise<string | null> {
  const { url, state } = cycle;
  const key = `${url}@${state.head}`;
  const before = context.reviewerReposts.get(key);
  context.reviewerReposts.set(key, keepingHold(before, { attempts: 0, ...ownerOf(cycle) }));
  const started = await cycle.startFresh({ counts: false });
  if (started.skipped === "posted") return null;
  if (started.skipped !== undefined) return restoreRetry({ ctx: context, key, before, line: unpostedLine(reason, retryAt) });
  if (started.refusal !== null) return scheduleRetry(context, { url, key, reason: `a fresh reviewer could not be started: ${started.refusal}` });
  log(`${url}: the verdict at ${state.head.slice(0, 8)} was still not posted, so a fresh reviewer was started for it`);
  return null;
}

/**
 * Records when the pool next starts a fresh reviewer for a head it gave up on, with the reason it gave up, and answers the line the run says (A11-485). On disk, so a restart keeps it. A head whose question a person has now answered (HEY-82) is owed it at once, with no `wait`.
 * @param context the pool
 * @param given the head's pull request, its `url@head` key, why the pool gave up, and how long before the retry
 * @param given.url the pull request's address
 * @param given.key the `url@head` of the head given up on
 * @param given.reason why the pool gave up on the verdict
 * @param given.wait milliseconds until the fresh reviewer, by default the verdict retry time
 */
export function scheduleRetry(context: PoolContext, { url, key, reason, wait = VERDICT_RETRY_MS }: VerdictRetryRequest): string {
  const retryAt = context.now() + wait;
  context.reviewerReposts.set(key, { ...(context.reviewerReposts.get(key) ?? { attempts: MAX_REPOST_ATTEMPTS }), reason, retryAt });
  rememberReviewers(context);
  log(`${url}: the verdict at ${splitHeadKey(key).head.slice(0, 8)} is not posted (${reason}), so a fresh reviewer is started for it at ${new Date(retryAt).toISOString()}`);
  return unpostedLine(reason, retryAt);
}

function restoreRetry({ ctx: context, key, before, line }: RestoreRetryRequest): string {
  if (before !== undefined) context.reviewerReposts.set(key, keepingHold(context.reviewerReposts.get(key), before));
  return line;
}
