// @ts-check
/** module: the queued ticket waits that another ticket's pull request ends, by being opened or merged (HEY-557) */
import { attemptAsync } from "../../../lib/attempt.ts";
import type { PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import { pullWaitsDue, recordPullReads, releaseWait } from "../../queue/queue-blocker-wait.ts";
import type { PullWait, StoppedForBlocker } from "../../queue/queue-blocker-wait.types.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { endingPull, mergedPullsOf } from "../../wait-on/ticket-pulls.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { log, messageOf, update } from "../pool-state.ts";
import type { DuePullWaits, EndedPullWait, PulledStates } from "./pool-ticket-wait.types.ts";
import { removeOwnRelations } from "./wait-relations.ts";

/**
 * The queued stopped runs with waits on pull requests to read, a run held back by a cycle round included.
 * @param entries the queue's entries
 * @param now the time, in ms
 */
export function duePullWaits(entries: readonly Entry[], now: number): DuePullWaits[] {
  return entries.flatMap((entry) => {
    const waits = pullWaitsDue(entry.cycleRound?.before ?? entry, now);
    return waits.length === 0 ? [] : { key: entry.ticket.key, waits };
  });
}

/**
 * Read the pull requests of the tickets the queued runs of `due` wait on, and let go of each wait one has ended. A tracker that cannot be asked changes nothing, and the next pass asks again: the deadline still ends the wait.
 * @param context the pool's context: its clock, queue store and tracker source
 * @param due the queued stopped runs with waits to read
 */
export async function releasePullWaits(context: PoolContext, due: readonly DuePullWaits[]): Promise<void> {
  for (const run of due) await releaseRun(context, run);
}

async function releaseRun(context: PoolContext, { key, waits }: DuePullWaits): Promise<void> {
  const stop = stopOf(context.store.get(), key);
  const pulled = stop === undefined ? [] : await readPulled(context, key, waits);
  if (stop === undefined) return;
  const mergedBefore = Object.fromEntries(pulled.map(({ waited, wait, pulls }) => [waited, wait.mergedBefore ?? mergedPullsOf(pulls)]));
  update(context, (queue) => recordPullReads(queue, key, { at: stop.at, mergedBefore, now: context.now() }));
  for (const { waited, wait, pulls } of pulled) {
    await releaseEnded(context, { key, waited, at: stop.at, pull: endingPull(wait.until, pulls, mergedBefore[waited]) });
  }
}

/**
 * The pull requests the tracker lists for each ticket the run `key` waits on: none when it cannot be asked, which the log says.
 * @param context the pool's context: its tracker source
 * @param key the run's ticket key
 * @param waits each wait by the ticket it is on
 */
async function readPulled(context: PoolContext, key: string, waits: DuePullWaits["waits"]): Promise<PulledStates[]> {
  const { source } = context;
  const waited = waits.map(([named]) => named);
  const read = await attemptAsync(async () => (await source.pullStates?.(waited)) ?? new Map<string, Readonly<Record<string, PullState>>>());
  if (!read.ok) {
    log(`${key}: the tracker could not say which pull requests ${waited.join(", ")} links (${messageOf(read.error)}), so the board asks again in a minute`);
    return [];
  }
  return waits.flatMap(([named, wait]): PulledStates[] => pulledStates(named, wait, read.value.get(named)));
}

/** The wait `wait` on `waited` with the `pulls` the tracker lists for it, or none when it did not say. PURE. */
const pulledStates = (waited: string, wait: PullWait, pulls: Readonly<Record<string, PullState>> | undefined): PulledStates[] => (pulls === undefined ? [] : [{ waited, wait, pulls }]);

/** The stop of the run `key` in `queue`, or of the run a cycle round holds back in its place. PURE. */
function stopOf(queue: Queue, key: string): StoppedForBlocker | undefined {
  const entry = find(queue, key);
  return (entry?.cycleRound?.before ?? entry)?.stoppedForBlocker;
}

/**
 * Let go of one wait a pull request ended: the relation the board made is removed, and the run no longer waits on that ticket. A wait no pull request ended, one that ended some other way while the tracker was read, or a later stop, is left alone.
 * @param context the pool's context
 * @param ended the run's key, the ticket waited on, the pull request if one ended the wait, and the stop the wait is of
 */
async function releaseEnded(context: PoolContext, ended: EndedPullWait): Promise<void> {
  const { key, waited, pull, at } = ended;
  const stop = stopOf(context.store.get(), key);
  if (pull === undefined || stop?.at !== at || !stop.keys.includes(waited)) return;
  const unremoved = await removeOwnRelations(context, { key, keys: [waited], recorded: stop.recorded ?? [] });
  update(context, (queue) => releaseWait(queue, { key, blockers: [waited], by: "pullRequest", unremoved, pull, now: context.now() }));
  log(`${key}: ${waited} has ${pull.state === "open" ? "opened" : "merged"} ${pull.url}, so it no longer waits on ${waited}`);
}
