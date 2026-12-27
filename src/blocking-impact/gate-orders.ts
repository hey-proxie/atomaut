/**
 * The orders the gate gives: the wake of a holder, the escalation to product-manager, and the order for each cycle move (agent-org#1426, #5009). Each names its cause, subject, discriminator and prompt; none does I/O.
 */
import type { Incident } from "./gate-messages.types.ts";

const MS_PER_MINUTE = 60 * 1000;

export const minutesSince = (since: number, now: number): number => Math.max(0, Math.round((now - since) / MS_PER_MINUTE));

/**
 * The ledger ref of an episode: the holder and when it began, so a second episode is a second event and `repeatsIn` can see the class repeat.
 * @param incident the holder and when its episode began
 */
export function episodeRef(incident: Pick<Incident, "holder" | "since">): string {
  return `${incident.holder}@${new Date(incident.since).toISOString()}`;
}
