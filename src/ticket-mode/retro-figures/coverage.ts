/** From when each source of `retro` holds records. PURE. */
import type { Sources, Window } from "./figures.types.ts";

/**
 * The day from which each source of `sources` holds records, or null when it was not read or has none; the code host's is `window`'s start unless the period before was read. PURE.
 */
export function coverageOf(sources: Sources, window: Window): Readonly<Record<string, number | null>> {
  const { record, waitDays } = sources;
  return {
    record: record?.begun ?? null,
    outcomes: earliestOf(sources.outcomes?.map(({ at }) => at)),
    sendBacks: earliestOf(sendBackTimes(sources)),
    waitDays: waitDays === null ? null : Date.parse(waitDays.since),
    stalls: earliestOf(sources.stalls?.map(({ since }) => since)),
    pulls: sources.pullsBeforeRead ? -Infinity : window.since,
  };
}

/** The times `sendBacks` is known to have covered: those of its records, and the start of the `record` of runs once it was read. PURE. */
function sendBackTimes({ sendBacks, record }: Sources): number[] {
  if (sendBacks === null) return [];
  const begun = record?.begun;
  return [...sendBacks.map(({ at }) => at), ...(typeof begun === "number" ? [begun] : [])];
}

const earliestOf = (times: readonly number[] = []): number | null => (times.length === 0 ? null : Math.min(...times));
