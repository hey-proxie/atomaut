// @ts-check
/** How memory and a run are said, on the card, in `board_status` and in the watchdog's log (HEY-141). PURE. */
import type { HostMemory } from "./reading.types.ts";
import type { UnitNamed } from "./words.types.ts";

const BYTES_PER_GB = 1024 ** 3;

/** `bytes` in gigabytes, to one place. PURE. */
const inGb = (bytes: number): string => (bytes / BYTES_PER_GB).toFixed(1);

/** `bytes` as `6.2 GB`. PURE. */
export const gbWords = (bytes: number): string => `${inGb(bytes)} GB`;

/** What of `memory` is free and what swap is used, as `18.2 of 30.0 GB free, swap 2.9 of 8.0 GB`. PURE. */
export const amountWords = (memory: HostMemory): string =>
  `${inGb(memory.availableBytes)} of ${gbWords(memory.totalBytes)} free, swap ${inGb(memory.swapTotalBytes - memory.swapFreeBytes)} of ${gbWords(memory.swapTotalBytes)}`;

/** What `run` is called where no queue says which it is: its ticket's key, else its unit. PURE. */
export const runLabel = (run: UnitNamed): string => ticketKeyOf(run) ?? run.unit;

/** The ticket's key a run's `unit` holds, with `_` for `-` (`scope.ts`'s `runUnitName`), or null for a unit that holds none, as of a run of the board's own. PURE. */
export function ticketKeyOf({ unit }: UnitNamed): string | null {
  const ticket = /^agent-org-run-([A-Z][A-Z0-9]*)_(\d+)$/.exec(unit);
  return ticket === null ? null : `${ticket[1]}-${ticket[2]}`;
}
