// @ts-check
/** The review a reviewer says it can give no verdict on (HEY-275). */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { ReviewBlock } from "../../../plugins/contracts/reviewer.types.ts";
import { redactForLog } from "../../pane-screen/pane-redact.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { blockedFrom, blockedLine, couldNotRun } from "../../review-blocks/block.ts";
import type { Blocked, Repost } from "../../reviewer-port/reviewer-memory-file.types.ts";
import { startOfLook } from "../../reviewer-port/reviewer-port.ts";
import { fileWrittenSince } from "../pool-rereview-unposted.ts";
import { sayOnce } from "../rereview-starts/say-once.ts";
import type { ReviewedHead } from "../reviewer-start-attempts.types.ts";
import { rememberReviewers } from "../reviewer-start-attempts/memory-file.ts";
import type { VerdictCycle } from "../unposted-verdicts.types.ts";
import { closeEndedReviewer } from "./ended-pane.ts";
import { ownerOf } from "./verdict-cycles.ts";

/** The line a run says of the head of `cycle`, on the pool `context`, whose reviewer is `blocked` (HEY-275). The reviewer has said all it will, so its pane is closed, on a later look if this one cannot; its checkout stays until a restart or the pull request's end. */
export async function blockedVerdict(context: PoolContext, cycle: VerdictCycle, blocked: Blocked): Promise<string> {
  const ref = { pr: cycle.url, head: cycle.state.head };
  if (await cycle.port.live(ref)) await closeEndedReviewer(context, cycle.port, ref);
  return blockedLine(blocked);
}

export async function isBlockKept(context: PoolContext, cycle: VerdictCycle): Promise<boolean> {
  const on = { ctx: context, reviewer: cycle.port, url: cycle.url, state: cycle.state };
  return !await hasWrittenVerdictSinceStart(on) && shouldKeepBlock(on, ownerOf(cycle));
}

/** Whether the newest reviewer of the head of `on` wrote a verdict file (HEY-275): one left in the reused checkout by the reviewer before it is not its word, so it does not hide why this one gave none. */
export async function hasWrittenVerdictSinceStart(on: ReviewedHead): Promise<boolean> {
  const look = on.ctx.reviewerMemory.looks.get(`${on.url}@${on.state.head}`);
  return await fileWrittenSince(on.reviewer, { pr: on.url, head: on.state.head }, look === undefined ? 0 : startOfLook(look)) !== null;
}

/** Keeps, in the pool, what the reviewer of the head of `on` wrote of why it can give no verdict (HEY-275), and answers whether it wrote any. `owner` says which cycle's record it is. */
export function shouldKeepBlock(on: ReviewedHead, owner: Pick<Repost, "since">): boolean {
  const { ctx: context, url, state: { head } } = on;
  const read = usableBlockOf(on);
  if (read === null) return false;
  const [key, blocked] = [`${url}@${head}`, blockedFrom(read)];
  context.reviewerReposts.set(key, { ...withoutKeys(context.reviewerReposts.get(key) ?? { attempts: 0 }, "retryAt"), ...owner, blocked });
  rememberReviewers(context);
  log(`${url}: the review of ${head.slice(0, 8)} is blocked (${blocked.fault}): ${couldNotRun(blocked)}; no other reviewer is started for it by itself`);
  return true;
}

/** What the newest reviewer of the head of `on` wrote of why it can give no verdict (HEY-275), or null. Words from before it started are an earlier one's; words the board cannot use are said once in the log, and count as none. */
function usableBlockOf(on: ReviewedHead): ReviewBlock | null {
  const { ctx: context, url, state: { head } } = on;
  const read = on.reviewer.blockedOf?.({ pr: url, head }) ?? null;
  if (read === null) return null;
  if ("unusable" in read) {
    sayOnce(context, `${url}@${head}#blocked-unusable`, `${url}: the reviewer for ${head.slice(0, 8)} left word that it could give no verdict, which cannot be used: ${redactForLog(read.unusable)}`);
    return null;
  }
  const look = context.reviewerMemory.looks.get(`${url}@${head}`);
  return look !== undefined && read.at < startOfLook(look) ? null : read;
}
