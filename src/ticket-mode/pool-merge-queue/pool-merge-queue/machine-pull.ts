// @ts-check
/** A removed pull request as the queue's machine reads it: the host's read with what the board itself knows of it. */
import { isPastNotMergingMinutes,NOT_ARMED_WHY } from "../../board-view/pull-requests/not-merging.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { QueuePull } from "../../pr-state-machine/merge-queue-types.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { withoutReturned } from "../../queue-returns/run-pulls.ts";
import { accountNameOf } from "../../reviewer-port/reviewer-port.ts";
import { isRefusalNote, stackMergeRequestOf } from "../../stacked-pulls/stack-merge.ts";
import type { Pull } from "../pool-merge-queue.types.ts";

/**
 * Whether the code host can ask the arm bot to arm a pull request (`auto-arm.yml`'s `arm-approved`, the dispatch the stack merge uses): the arm bot re-reads the pull request and arms it only when it is approved, open and held by nobody.
 * @param context the pool's context, with the code host
 */
export const canAskArmBot = (context: PoolContext): boolean => context.codeHost.requestStackMerge !== undefined;

/**
 * Whether the round the board started for a removal is over and left the pull request where it was: the run is finished with a worker that is neither waiting on a person's answer (`needs-human`) nor handed back at the round cap (`handedBack`), both of which
 * are a person's to decide and are not the board's to override by arming the pull request. PURE.
 * @param entry the run whose round is asked about
 */
const isRoundOver = (entry: Entry): boolean => entry.handedBack === undefined && entry.outcome?.kind !== "needs-human";

/**
 * The open `pull` of the run `entry` as the machine reads it, over `context`'s code host: its address `url`, its `read`, and what the board itself knows of it.
 * @param context the pool's context, with the code host
 * @param entry the run the pull request is in
 * @param pull the open pull request
 */
export const queuePullOf = async (context: PoolContext, entry: Entry, pull: Pull): Promise<QueuePull> => {
  const unarmedSince = unarmedSinceOf(context, entry, pull);
  const { url } = pull;
  const read = await withoutReturned(context, url, withoutOwnDequeues(context, pull.read));
  return { url, read, now: context.now(), canRearm: canAskArmBot(context), canReadRuns: context.codeHost.readCiRun !== undefined, roundOver: isRoundOver(entry), ...(unarmedSince !== undefined && { unarmedSince }) };
};

/**
 * `read` without the dequeues of the board's own account on `context`, which are its holds and nobody's removal (HEY-371), as a person's hold reads them.
 * @param context the pool's context, which names the board's own account
 * @param read what the board read of the pull request
 */
function withoutOwnDequeues(context: PoolContext, read: Pull["read"]): Pull["read"] {
  const own = context.ownLogin?.value ?? null;
  if (own === null || read.queue === undefined) return read;
  const removals = read.queue.removals.filter(({ reason, actor }) => reason !== "manual" || actor === null || accountNameOf(actor) !== accountNameOf(own));
  return { ...read, queue: { ...read.queue, removals } };
}

/**
 * Since when the run `entry` has had the pull request at `url` approved, green and unarmed, at the head its `read` is of, where `context`'s board may ask the arm bot to arm it first (HEY-56), else undefined. The watch's mark on the head (`markedHeads`)
 * says it is not merging for want of auto-merge alone; time the pull request spent armed does not count toward the minutes. Reads the pool's clock and its cache of merge flows.
 * @param context the pool's context, with its clock and merge flows
 * @param entry the run the pull request is in
 * @param pull the open pull request
 * @param pull.url its address
 * @param pull.read what the watch read of it
 */
function unarmedSinceOf(context: PoolContext, entry: Entry, { url, read }: Pull): number | undefined {
  const head = entry.pullHeads?.[url];
  if (head?.head !== read.head || head.notMerging !== NOT_ARMED_WHY) return undefined;
  if (isFirstAskBarred(context, entry, url)) return undefined;
  const since = head.unarmedSince;
  return since !== undefined && isPastNotMergingMinutes(since, context.now()) ? since : undefined;
}

/**
 * Whether the first ask of the pull request at `url` is not to be made although its head reads unarmed: `context` never read its repository's merge flow, so neither the flow nor the default branch is known; or the run `entry` notes that GitHub refused its
 * stack merge, which the board does not ask about again at that head (`stackMergeStep`).
 * @param context the pool's context, with its merge flows
 * @param entry the run the pull request is in
 * @param url the address of the pull request
 */
function isFirstAskBarred(context: PoolContext, entry: Entry, url: string): boolean {
  const repository = stackMergeRequestOf(url)?.repo;
  const flow = repository === undefined ? undefined : context.mergeFlows.get(repository)?.flow;
  return !flow || isRefusalNote(entry.retargets?.[url] ?? "");
}
