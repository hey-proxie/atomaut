// @ts-check
import { attemptAsync } from "../../lib/attempt.ts";
import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { queuedRounds, roundSettled, settleRoundPulls } from "../queue/rounds/queue-round-pulls.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";

/** The host's words for a pull request's state, as the board records it. */
const STATES: Readonly<Record<string, PullState>> = { OPEN: "open", MERGED: "merged", CLOSED: "closed" };

/**
 * Read the state of every pull request each queued review round names. A pull request that merged or closed is no longer open for the round and holds nothing; a round left with none is dropped, and its ticket goes back to the board as the
 * finished run it continued, which the tracker sweep completes or queues for its next step. Said in the log, once, when it happens.
 * Nothing is settled while a pass is filling slots, before or after the reads: that pass chose its starts from the queue as it was, so a round that became a finished run under it would be started as one. The next watch settles it, as `startRound` in `pool-base-merge.ts` waits.
 * @param context the pool's context
 */
export async function settleQueuedRounds(context: PoolContext): Promise<void> {
  const { store, tickState } = context;
  if (tickState.busy) return;
  for (const entry of queuedRounds(store.get())) {
    if (await doesSettleStopPass(context, entry)) return;
  }
}

async function doesSettleStopPass(context: PoolContext, entry: Entry): Promise<boolean> {
  const { now, store, tickState } = context;
  const key = entry.ticket.key;
  const states = await readStates(context, entry);
  if (tickState.busy) return true;
  const settled = roundSettled(store.get(), key, states);
  if (settled === null) return false;
  update(context, (queue) => settleRoundPulls(queue, key, { states, now: now() }));
  const named = settled.left.map((url) => `${pullLabel(url)} ${states[url]}`).join(", ");
  log(`${key}: ${named}, so ${settled.dropped ? "its queued round was dropped and the ticket is back on the board for the next step" : "it is no longer open for the queued round, which goes on with the pull requests still open"}`);
  return false;
}

/**
 * The state of each pull request the round names that the host could say, by URL. One it cannot say is left out, and the next watch asks again.
 * @param context the pool's context
 * @param entry the queued run whose round names the pull requests
 */
export async function readStates(context: PoolContext, entry: Entry): Promise<Record<string, PullState>> {
  const states: Record<string, PullState> = {};
  for (const { url } of openPulls(entry)) {
    const state = await readState(context, entry, url);
    if (state !== undefined) states[url] = state;
  }
  return states;
}

/**
 * The state of `url`, a pull request the round of `entry` names, as the code host of `context` says it, or undefined when it could not say. A read that fails is said, and the next watch asks again.
 * @param context the pool's context
 * @param entry the queued run whose round names the pull request
 * @param url the pull request's address
 */
async function readState(context: PoolContext, entry: Entry, url: string): Promise<PullState | undefined> {
  const read = await attemptAsync(() => context.codeHost.readPullState(url));
  const key = `round-state ${entry.ticket.key} ${url}`;
  if (read.ok) {
    readAnswered(context, key);
    return STATES[read.value ?? ""];
  }
  readMissed(context, { key, service: "github", words: `${entry.ticket.key}: the state of ${url} could not be read (${messageOf(read.error).split("\n", 1)[0]}), so its queued round keeps it; the next watch asks again`, undone: "queued rounds keep pull requests that may have ended" });
  return undefined;
}
