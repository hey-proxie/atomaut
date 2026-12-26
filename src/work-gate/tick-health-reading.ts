/**
 * The tick's own health, read from the cost file and the wake ledger: how long the tick takes and how many of its wakes overran, for the org-health reads.
 */
import type { Unreadable } from "../lib/unreadable.types.ts";
import { readFileSync } from "node:fs";
import { stateEntryPath } from "../host/host-config.ts";
import { TICK_COST_FILE, tickHealthOf } from "../ticks/work-tick-health.ts";
import type { TickHealth } from "../work-tick-health/tick-reading.types.ts";

/**
 * agent-org#1208: THE TICK WALL'S p50/p95 AND THE `tick-overran` WAKES OF THE LAST 24 h, from the cost file and the wake ledger the tick keeps beside each other. `{ unreadable }` is a cost
 * file that could not be read (a stated unknown, never a clean window); an unreadable ledger leaves the wakes "not read", never 0.
 */
export function tickHealthNow(): TickHealth | Unreadable {
  const costText = textOrNull(stateEntryPath(TICK_COST_FILE));
  if (costText === null) return { unreadable: "the tick cost file" };
  return tickHealthOf({ costText, ledgerText: textOrNull(stateEntryPath("wake-ledger")), now: Date.now() });
}

/**
 * The text of a file, or `null` when it cannot be read.
 * @param path the file to read
 */
function textOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}
