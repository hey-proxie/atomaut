/**
 * The fake tracker's `changedSince` (contract 1.16). A ticket's `updatedAt` here is when the fake first saw it as it is now, whatever write changed it, so it moves on every change and never otherwise.
 */
import type { TicketSource } from "../contracts/tracker.types.ts";
import { type Held, type Tickets } from "./tracker-held.ts";

/** Each ticket as it was last seen, and when. */
type Seen = Map<string, { as: string; at: number }>;

/**
 * The read of what changed. The call is recorded in `calls`.
 * @param held the tickets the fake holds
 * @param calls the list the call is recorded in
 */
export function changesReadOf(held: Tickets, calls: string[]): Pick<TicketSource, "changedSince"> {
  const seen: Seen = new Map();
  return {
    async changedSince(since) {
      calls.push("changedSince");
      return [...held].map(([key, entry]) => ({ key, at: changedAt(seen, key, entry) })).filter(({ at }) => at >= since).map(({ key, at }) => ({ key, updatedAt: new Date(at).toISOString() }));
    },
  };
}

function changedAt(seen: Seen, key: string, { ticket, statusType }: Held): number {
  const as = JSON.stringify([statusType, ticket]);
  const last = seen.get(key);
  if (last?.as === as) return last.at;
  const at = Math.max(Date.now(), (last?.at ?? 0) + 1);
  seen.set(key, { as, at });
  return at;
}
