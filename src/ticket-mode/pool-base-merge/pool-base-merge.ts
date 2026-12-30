// @ts-check
import { attemptAsync } from "../../lib/attempt.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { BaseMerge } from "../pool-settle/pool-outcome.types.ts";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import { restoreStep } from "../queue/rounds/queue-round-restore.ts";
import type { KeptListingInput, KeptMergeInput } from "./pool-base-merge.types.ts";
import { mergeBaseInto } from "./pool-base-merge/base-update.ts";
import { startRound } from "./pool-base-merge/conflict-round.ts";
import { readKeptOpen } from "./pool-base-merge/kept-reads.ts";
import type { OpenPull } from "./pool-base-merge/kept-reads.types.ts";
import { isStillKept } from "./pool-base-merge/run-standing.ts";
import { sweepUnheldPulls } from "./pool-base-merge-unheld.ts";
export { restoreAfterRound } from "../queue/rounds/queue-round-restore.ts";

/**
 * Sweep the open pull requests of every ticket on the queue that the finished runs' watch (`watchFeedback`) does not read: the next step's earlier pull requests while it is queued, running or planned, the ones kept across a re-queue,
 * and the ones of a run that ended asking a person. Then the open pull requests no ticket holds ({@link sweepUnheldPulls}). Sweeps never overlap. Resolves to whether a conflict round was queued, which the caller answers by letting the pool start it. Never rejects.
 * Every open pull request the board opened is looked at, whatever phase its run is in: a pull request of a ticket queued for its next step, queued again, or whose run ended asking a person is in no finished run's record, so `watchFeedback` does not read it.
 * @param context the pool's context
 */
export async function watchKeptPulls(context: PoolContext): Promise<boolean> {
  return context.keptSweep.runAlone(false, async () => {
    let isQueued = false;
    const swept = await attemptAsync(async () => {
      for (const { ticket } of untilStop(context.store.get().entries)) isQueued = (await sweepTicket(context, ticket.key)) || isQueued;
      if (!isBoardStopping()) await sweepUnheldPulls(context);
    });
    if (!swept.ok) log(`the pull requests kept for the queue's tickets could not all be looked at: ${messageOf(swept.error).split("\n", 1)[0]}`);
    return isQueued;
  });
}

/**
 * One ticket's sweep: the step a finished round held back is queued again, and the ticket's pull requests that no finished run's watch reads are read and brought up to date, or handed to a conflict round. Returns whether a round was queued.
 * The reads took time: a run that was stopped, dismissed or settled meanwhile is not brought up to date from the copy this sweep began with.
 * @param context the pool's context
 * @param key the ticket's key
 */
async function sweepTicket(context: PoolContext, key: string): Promise<boolean> {
  restoreStep(context, key);
  const open = await readKeptOpen(context, key);
  if (open === null) return false;
  const latest = find(context.store.get(), key);
  if (!isStillKept(latest)) return false;
  const decided = await mergeKeptOpen({ ctx: context, key, latest, open });
  return startRound(context, key, decided);
}

async function mergeKeptOpen({ ctx: context, key, latest, open }: Readonly<KeptMergeInput>): Promise<readonly OpenPull[]> {
  const before = new Map(open.map(({ url }) => [url, context.baseMerges.get(url)]));
  const listings: Promise<void>[] = [];
  for (const pull of open) {
    if (!isStillKept(find(context.store.get(), key))) break;
    await mergeBaseKeepingListing({ ctx: context, entry: latest, pull, listings });
  }
  await Promise.all(listings);
  return decidedRounds(context, open, before);
}

async function mergeBaseKeepingListing({ ctx: context, entry, pull, listings }: Readonly<KeptListingInput>): Promise<void> {
  const listing = await mergeBaseInto(context, entry, pull);
  if (listing !== null) listings.push(listing.settled);
}

function decidedRounds(context: PoolContext, open: readonly OpenPull[], before: ReadonlyMap<string, BaseMerge | undefined>): OpenPull[] {
  return open.filter(({ url, read }) => {
    const now = context.baseMerges.get(url);
    return now !== before.get(url) && now?.step === "round" && now.head === read.head;
  });
}
