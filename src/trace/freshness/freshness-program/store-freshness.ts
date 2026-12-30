/**
 * The reading of the store's freshness: its newest turn, the messages it owes a turn for, and whether anyone is working.
 */
import type { Freshness } from "../freshness-reading.types.ts";
import { owedTurns } from "./owed-turns.ts";
import { areSessionsWorking } from "./sessions-working.ts";
import type { StoreFreshnessInput } from "./store-freshness.types.ts";
import { newestTurnAt, unmetOwed } from "./store-turns.ts";

/**
 * Stale is an owed message with no turn (`unmet`, see the header). `ageMs` is `null` for a store with no turn at all; that alone is not stale, since an owed message is what makes it so.
 * @param options what the reading reads
 * @param options.storePath the store to read
 * @param options.now the time of the reading, in milliseconds
 * @param options.roots the roots the transcripts live under
 */
export function storeFreshness({ storePath, now, roots }: StoreFreshnessInput): Freshness {
  const newest = newestTurnAt(storePath, now);
  const ageMs = newest === null ? null : Math.max(0, now - newest);
  const unmet = unmetOwed(storePath, owedTurns({ roots, now }));
  return { newestTurnAt: newest, ageMs, working: areSessionsWorking({ roots, now }), unmet, stale: unmet.length > 0 };
}
