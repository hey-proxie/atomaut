/** When the delivery ledger shows the chairman was first told of an incident that is still open. */
import { readLedgerLines } from "../../ledger/ledger.ts";
import type { LedgerLine } from "../../ledger/ledger.types.ts";
import type { EpisodeQuery } from "./episode-start.types.ts";

/**
 * Whether a ledger line closes an episode: a withdrawn line, or a sent "cleared" one.
 * @param line the ledger line
 */
const isClearingLine = (line: LedgerLine): boolean => line.status === "withdrawn" || (line.status === "sent" && line.kind === "cleared");

/**
 * When the chairman was TOLD of the episode of `key` that is open now: the ledger's first delivered line since the last clear. The ledger is the only memory
 * of an episode (the sources keep none), and what it holds is the send, not the start, so this is a floor on how long the thing stood. `null` when the ledger
 * holds no open episode for the key; an unreadable ledger throws.
 * @param options the ledger and the incident key
 * @param options.ledgerPath the delivery ledger
 * @param options.key the incident key
 */
export function readEpisodeStart({ ledgerPath, key }: EpisodeQuery): number | null {
  let told: number | null = null;
  for (const line of readLedgerLines(ledgerPath)) {
    if (line.direction === "in" || line.key !== key) continue;
    if (isClearingLine(line)) told = null;
    else if (["sent", "digested"].includes(String(line.status)) && ["first", "update", "reminder"].includes(String(line.kind))) told ??= Date.parse(line.ts);
  }
  return told;
}
