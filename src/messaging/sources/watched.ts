import { stateFingerprint } from "../watch/event.ts";
import type { Readers } from "../placeholders.ts";
import type { Watch } from "../watch/watch-list.ts";
import { WATCHABLE, WATCH_KIND, activeWatches, readState, watchKey } from "../watch/watch-list.ts";
import { observe } from "./stall.ts";

/**
 * One event per watched thing whose state differs from the last the chairman was given, in the order they were added.
 * Nothing is remembered here, so a change the provider refused is offered again on the next tick, and an unchanged thing offers nothing, since the core would call that a duplicate.
 * A thing that cannot be read is `cannot-ask`, never unchanged and never ended: its watch stays, the others are read, and the reason is logged.
 * A thing that reached its final state is offered once like any other change, and `activeWatches` stops listing it once the core has told it.
 * @param options what the tick reads from
 * @param options.lines the ledger as it stands: the watches and what they were last told are both read from it
 * @param options.readers the placeholder readers the states are read with
 * @param options.now the clock
 * @param options.repo the repository the events link to
 * @param options.log receives each line logged while observing
 */
export async function observeWatched({ lines, readers, now, repo, log = () => {} }: { lines: Record<string, any>[]; readers: Readers; now: () => number; repo: string; log?: (line: string) => void; }): Promise<{ events: Record<string, unknown>[]; cannotAsk: { source: string; reason: string; }[]; }> {
  const parts = await Promise.all(activeWatches(lines).map((watch) => observe(
    watchKey(watch.thing),
    async () => {
      const state = await readState(watch, { readers, now });
      return stateFingerprint({ state }) === (watch.toldHash ?? watch.baselineHash) ? [] : [eventOf(watch, state, { repo, at: now() })];
    },
    log,
  )));
  return { events: parts.flatMap((part) => part.events), cannotAsk: parts.flatMap((part) => part.cannotAsk) };
}

function eventOf({ thing, kind, id }: Watch, state: string, { repo, at }: { repo: string; at: number; }): Record<string, unknown> {
  const { label, link } = WATCHABLE[kind];
  return {
    key: watchKey(thing), kind: WATCH_KIND, severity: "info", firstSeenAt: at, text: `${label(id)}: now ${state}`,
    links: link === null ? [] : [link(repo, id)], resolved: false, state,
  };
}
