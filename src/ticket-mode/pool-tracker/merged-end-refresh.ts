/**
 * The next step does not wait for the tracker's timer (HEY-530): a run that ends with its pull request merged has that recorded on it, and one refresh starts at once. The timer's refresh joins this one rather than running beside it, since two would write a ticket twice.
 */
import { recordPullStates } from "../queue/queue-transitions.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { MergedEnd, Now, Refresh, Running, SerialRefresh } from "./merged-end-refresh.types.ts";

/** How long a refresh under way is joined rather than run beside, in milliseconds: the tracker's timer interval. A refresh older than that may be hung, and must not stop the ones after it (HEY-408). */
export const JOINED_MS = 120_000;

/**
 * A refresh that runs one at a time while it is young ({@link JOINED_MS}): `timed` joins the one under way, and `owed` also has one more follow it, since it may have read before what `owed` is asked for. The loop's last look at what is owed and the end of the run are one synchronous step, so no ask falls between them.
 * @param refresh one refresh of the tracker
 * @param now the time now, in milliseconds
 */
export function serialRefresh(refresh: Refresh, now: Now): SerialRefresh {
  const serial = new Serial(refresh, now);
  return { timed: () => serial.share(), owed: () => serial.follow() };
}

class Serial {
  private readonly refresh: Refresh;
  private readonly now: Now;
  private running: Running | undefined;
  private isOwed = false;

  constructor(refresh: Refresh, now: Now) {
    this.refresh = refresh;
    this.now = now;
  }

  follow(): Promise<void> {
    this.isOwed = this.running !== undefined;
    return this.share();
  }

  share(): Promise<void> {
    if (this.running !== undefined && this.now() - this.running.since < JOINED_MS) return this.running.done;
    const since = this.now();
    const done = this.drain(since);
    this.running = { since, done };
    return done;
  }

  private async drain(since: number): Promise<void> {
    try {
      do {
        this.isOwed = false;
        await this.refresh();
      } while (this.isOwed && this.running?.since === since);
    } finally {
      if (this.running?.since === since) this.running = undefined;
    }
  }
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
  const refreshing = refresh();
  void holdUntilEnded(refreshing);
  void refreshing.catch((error: unknown) => log(`${key}: the refresh after its merged end failed, and the next one does its work: ${messageOf(error).split("\n", 1)[0]}`));
}

/** The refreshes that merged ends started and that have not ended: nothing waits for one but {@link mergedEndRefreshesSettled}. */
const underWay = new Set<Promise<void>>();

async function holdUntilEnded(refreshing: Promise<void>): Promise<void> {
  underWay.add(refreshing);
  await Promise.allSettled([refreshing]);
  underWay.delete(refreshing);
}

/** Resolves once no refresh that a merged end started is under way, one begun during the wait included: for a test, which must not remove a board's state folder while one still writes there. */
export async function mergedEndRefreshesSettled(): Promise<void> {
  while (underWay.size > 0) await Promise.allSettled(underWay);
}
