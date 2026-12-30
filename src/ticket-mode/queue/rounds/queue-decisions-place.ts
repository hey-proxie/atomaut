// @ts-check
/**
 * module: where a Decisions round waits in the queue (HEY-135) -- ahead of every queued run that is not one, since a queued round whose pull requests merge is dropped (`queue-round-pulls.ts`). A round behind the runs queued before the change waited for a
 * slot until the merge (A11-254). PURE.
 */
import type { Entry } from "../queue-entries-and-outcomes.ts";

/** Whether `entry` is a Decisions round that has not started. PURE. */
const isWaitingDecisionsRound = (entry: Entry): boolean => entry.phase === "queued" && entry.decisions === true;

/**
 * `entries` with the Decisions round `round` in its place; an entry the ticket already had leaves. The Decisions rounds already waiting and then `round`, so they start in the order their changes came, go where the first other queued run is; every
 * other entry keeps its order. PURE.
 */
export function withDecisionsRound(entries: readonly Entry[], round: Entry): Entry[] {
  const others = entries.filter((entry) => entry.ticket.key !== round.ticket.key);
  const waiting = others.filter(isWaitingDecisionsRound);
  const rest = others.filter((entry) => !isWaitingDecisionsRound(entry));
  const firstQueued = rest.findIndex((entry) => entry.phase === "queued");
  const at = firstQueued === -1 ? rest.length : firstQueued;
  return [...rest.slice(0, at), ...waiting, round, ...rest.slice(at)];
}
