// @ts-check
/** How a memory reading is said, on the card, in `board_status` and in the watchdog's log, and the two lines the hold turns at (HEY-141). PURE. */
import type { HostMemory, RunMemory } from "./reading.ts";

/** The share of the host's memory in use at which starts are held. */
export const HOLD_AT_PERCENT = 85;

/** A hold that stands ends only once less than this is in use, so it does not start and stop on every pass at the line. */
export const LIFT_UNDER_PERCENT = 80;

/** How every reason of a memory hold begins, which is how `board_status` knows the hold stands. */
export const MEMORY_HOLD_PREFIX = "held for memory: ";

const BYTES_PER_GB = 1024 ** 3;

/** The share of `totalBytes` in use, by the kernel's own estimate of what is available (`availableBytes`). PURE. */
export const usedPercent = ({ totalBytes, availableBytes }: HostMemory): number => ((totalBytes - availableBytes) * 100) / totalBytes;

/** Whether `percent` used starts a hold. PURE. */
export const startsHold = (percent: number): boolean => percent >= HOLD_AT_PERCENT;

/** Whether `percent` used keeps a hold that already stands. PURE. */
export const keepsHold = (percent: number): boolean => percent >= LIFT_UNDER_PERCENT;

/** `bytes` in gigabytes, to one place. PURE. */
const inGb = (bytes: number): string => (bytes / BYTES_PER_GB).toFixed(1);

/** `bytes` as `6.2 GB`. PURE. */
export const gbWords = (bytes: number): string => `${inGb(bytes)} GB`;

/** The share of `memory` in use as `85%`, rounded down, so a figure under a line never reads as at it. PURE. */
export const percentWords = (memory: HostMemory): string => `${Math.floor(usedPercent(memory))}%`;

/** What of `memory` is in use, as `(18.6 of 30.0 GB), swap 0.1 of 8.0 GB`, after the share in use. PURE. */
export const amountWords = (memory: HostMemory): string =>
  `(${inGb(memory.totalBytes - memory.availableBytes)} of ${gbWords(memory.totalBytes)}), swap ${inGb(memory.swapTotalBytes - memory.swapFreeBytes)} of ${gbWords(memory.swapTotalBytes)}`;

/** What a run is called where no queue says which it is: its ticket's key, else its unit, both of which `run` gives. PURE. */
export const runLabel = (run: Pick<RunMemory, "unit">): string => ticketKeyOf(run) ?? run.unit;

/** The ticket's key a run's `unit` holds, with `_` for `-` (`scope.ts`'s `runUnitName`), or null for a unit that holds none, as of a run of the board's own. PURE. */
export function ticketKeyOf({ unit }: Pick<RunMemory, "unit">): string | null {
  const ticket = /^agent-org-run-([A-Z][A-Z0-9]*)_(\d+)$/.exec(unit);
  return ticket === null ? null : `${ticket[1]}-${ticket[2]}`;
}

/** Why nothing starts while the hold stands, in the figures of `memory`. A hold that stands under the line it began at says that it began there. PURE. */
export function holdSentence(memory: HostMemory): string {
  const stands = startsHold(usedPercent(memory)) ? `at or past ${HOLD_AT_PERCENT}%` : `which reached ${HOLD_AT_PERCENT}%`;
  return `${MEMORY_HOLD_PREFIX}the host's memory is ${percentWords(memory)} used ${amountWords(memory)}, ${stands}; nothing starts until it is under ${LIFT_UNDER_PERCENT}%`;
}
