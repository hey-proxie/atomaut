/**
 * The next step does not wait for the tracker's timer (HEY-530): a run that ends with its pull request merged has that recorded on it, and one refresh starts at once. The timer's refresh and this one are never two at a time, since two would write a ticket twice.
 */
import { recordPullStates } from "../queue/queue-transitions.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { MergedEnd, Refresh, RefreshState, SerialRefresh } from "./merged-end-refresh.types.ts";

/**
 * A refresh that runs one at a time: `timed` joins the one under way, and `owed` also has one more follow it, since it may have read before what `owed` is asked for.
 * @param refresh one refresh of the tracker
 */
export function serialRefresh(refresh: Refresh): SerialRefresh {
  const state: RefreshState = { isOwed: false };
  let running: Promise<void> | undefined;
  const run = async (): Promise<void> => {
    try { await drain(refresh, state); } finally { running = undefined; }
  };
  const timed = (): Promise<void> => (running ??= run());
  return { timed, owed: () => { state.isOwed = running !== undefined; return timed(); } };
}

/** Runs `refresh`, and again for as long as `state` says one more is owed. */
async function drain(refresh: Refresh, state: RefreshState): Promise<void> {
  do {
    // eslint-disable-next-line no-param-reassign -- the flag `owed` raises while this runs is what the loop reads
    state.isOwed = false;
    await refresh();
  } while (state.isOwed);
}

/**
 * Records the pull requests at `urls` merged on the finished run `key` and starts a refresh. A refresh that fails is said, and the timer's does its work.
 * @param context the pool's context
 * @param key the key of the run that ended
 * @param options the merged pull requests, and the refresh to start
 * @param options.urls the run's pull requests the board has read as merged
 * @param options.refresh starts the refresh
 */
export function refreshAfterMergedEnd(context: PoolContext, key: string, { urls, refresh }: MergedEnd): void {
  const entry = context.store.get().entries.find((each) => each.ticket.key === key);
  if (entry?.phase !== "finished" || urls.every((url) => entry.pullStates?.[url] === "merged")) return;
  const states = { ...entry.pullStates, ...Object.fromEntries(urls.map((url) => [url, "merged" as const])) };
  update(context, (queue) => recordPullStates(queue, new Map([[key, states]]), context.now()));
  void refresh().catch((error: unknown) => log(`${key}: the refresh after its merged end failed, and the next one does its work: ${messageOf(error).split("\n", 1)[0]}`));
}
