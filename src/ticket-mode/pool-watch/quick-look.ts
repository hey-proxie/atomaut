/** The quick look at the runs that an event of herdr's asks for, between the pool's passes (HEY-281). */
// @ts-check

import type { PoolContext } from "../pool/pool-context.types.ts";
import { type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { readListings } from "./herdr-listing.ts";
import { watchParked } from "./parked-runs.ts";
import { watchBoardRuns, watchRunning } from "./running-watch.ts";

/**
 * The look an event of herdr's asks for (HEY-281): the same listings as a pass, then what a pass does with a run that stopped with an outcome, or that stopped at a dialog. It acts on what is there and never ends a run
 * for what is missing, sends no prompt for a wait, and leaves a run this board started and has not seen up to its start and the pass. When it ends a run of the pool `context`, a pass is asked for, which fills the slot.
 */
export async function quickWatch(context: PoolContext): Promise<void> {
  const listed = await readListings(context, { quick: true });
  if (listed === null) return;
  const before = runsUnderWay(context.store.get());
  await watchRunning(context, listed.status, { resumed: new Set(), quick: true });
  const parked = watchParked(context, { status: listed.status, quick: true });
  if (parked !== null) await parked;
  await watchBoardRuns(context, { status: listed.status, quick: true });
  const after = new Set(runsUnderWay(context.store.get()));
  if (before.some((run) => !after.has(run))) context.wake.run();
}

/** The runs of `queue` that are running, by name: its tickets', its new-ticket runs and its publish run. PURE. */
const runsUnderWay = (queue: Queue): string[] => [
  ...queue.entries.filter((entry) => entry.phase === "running").map((entry) => entry.ticket.key),
  ...(queue.writers ?? []).filter((run) => run.phase === "running").map((run) => run.id),
  ...(queue.publish?.phase === "running" ? ["publish"] : []),
];
