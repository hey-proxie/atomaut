/**
 * One look at a pull request and its reviewer: reads the head, records what the pool saw, starts or closes the reviewer, and says what the pool still owes it.
 */
import { recordSendBacks } from "../paperwork/gate.ts";
import { isHeld } from "../paperwork/holds.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { startedOf } from "./rereview-starts.ts";
import type { EarlyGiven, LookRequest, LookResult, LookStarts } from "./reviewer-look.types.ts";
import { firstStartOf, greenSeenOf, isStartableOf } from "./reviewer-look/first-start.ts";
import { readForLook } from "./reviewer-look/look-read.ts";
import { closeOwedOf, forgetEarlierBlocks, refusalsOf } from "./reviewer-look/owed-before-start.ts";
import { settleLook } from "./reviewer-look/pull-read.ts";
import { restartRefusalsOf } from "./reviewer-start-attempts.ts";
import type { ReviewedHead } from "./reviewer-start-attempts.types.ts";
import { reviewLabel } from "./reviewer-start-attempts/fit-wait.ts";
import { paperworkHoldOf } from "./reviewer-start-attempts/head-holds.ts";
import { unpostedOf } from "./unposted-verdicts.ts";
export { recordReview, reviewsRecorded } from "./review-token-record.ts";

/** {@link reviewPull}, with no other look at the pull request under way. A head with no review gets its first review's verdict seen to, and one with a review posted gets its re-review's (HEY-145). `context` is the pool, `reviewer` the reviewer port it starts, `url` the pull request, and `given` the state the last look read, with `early` saying whether its start may be early. */
export async function lookAt({ ctx: context, reviewer, url, given }: LookRequest): Promise<LookResult | null> {
  restartRefusalsOf(context).delete(url);
  const state = await readForLook({ ctx: context, reviewer, url, given: given.state });
  if (state === null) return null;
  recordSendBacks(context, url, state.reviews);
  await recheckHold(context, url, state);
  const on: ReviewedHead = { ctx: context, reviewer, url, state };
  const { carried, posted, unposted, started } = await lookStartsOf(on, given);
  await settleLook(on, { carried, posted, unposted, started });
  return { state, unposted };
}

/** Reads again a head of `url` at `state` that `context` holds for paperwork and whose description has changed, started already or not, so the block ends with what was missing (HEY-375). */
async function recheckHold(context: PoolContext, url: string, state: ReviewState): Promise<void> {
  if (isHeld(context.reviewerReposts.get(`${url}@${state.head}`))) await paperworkHoldOf(context, url, state);
}

async function lookStartsOf(on: ReviewedHead, given: EarlyGiven): Promise<LookStarts> {
  const { ctx: context, url, state } = on;
  context.fit.waits.delete(reviewLabel(url));
  forgetEarlierBlocks(context, url, `${url}@${state.head}`);
  const { carried, posted } = await refusalsOf(on);
  const unposted = await unpostedOf(on, { posted });
  const startable = await isStartableOf(on, { posted });
  greenSeenOf(on, { posted, startable });
  const first = await firstStartOf(on, { startable, early: given.early });
  await closeOwedOf(on);
  return { carried, posted, unposted, started: await startedOf(on, first) };
}
