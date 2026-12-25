// @ts-check
/**
 * The memory the host keeps free whatever anyone declares, and whether it is short of it now (HEY-249). PURE.
 *
 * NO LEASE COUNTS EVERYTHING: the board itself grows, and a run goes past its expected peak. So a floor of the live `MemAvailable` is kept from every lease and start, and nothing is admitted while the host is under it.
 *
 * SWAP ONLY RAISES THE FLOOR AND NEVER HOLDS BY ITSELF. Pages stay swapped out long after a spike (`host-pressure/state.ts`), so a host with full swap and memory to spare still admits.
 */
import type { HostSample } from "../host-pressure/sample.types.ts";

const BYTES_PER_GB = 1024 ** 3;

/** The floor of a large host, and the share of a small one's memory that is the most its floor takes. */
const FLOOR_BYTES = 4 * BYTES_PER_GB;
const FLOOR_HOST_SHARE = 6;

/** Under a quarter of swap free, the host keeps half as much again. */
const LOW_SWAP_SHARE = 4;
const LOW_SWAP_FACTOR = 1.5;

/** The floor a host of `totalBytes` keeps with swap to spare. PURE. */
export const ordinaryFloor = ({ totalBytes }: Pick<HostSample, "totalBytes">): number => Math.min(FLOOR_BYTES, Math.floor(totalBytes / FLOOR_HOST_SHARE));

/** Whether `swapFreeBytes` is under a quarter of the host's `swapTotalBytes`. A host with no swap is not short of it. PURE. */
const isSwapLow = ({ swapTotalBytes, swapFreeBytes }: HostSample): boolean => swapFreeBytes < swapTotalBytes / LOW_SWAP_SHARE;

/** The floor the host of `sample` keeps now. PURE. */
export const floorOf = (sample: HostSample): number => Math.floor(ordinaryFloor(sample) * (isSwapLow(sample) ? LOW_SWAP_FACTOR : 1));

const figure = (bytes: number): string => (bytes / BYTES_PER_GB).toFixed(1);

/** Why nothing is admitted on the host of `sample` while it has less available than its floor, or null. PURE. */
export function shortReason(sample: HostSample): string | null {
  const floor = floorOf(sample);
  if (sample.availableBytes >= floor) return null;
  const swap = isSwapLow(sample) ? `, swap ${figure(sample.swapTotalBytes - sample.swapFreeBytes)} of ${figure(sample.swapTotalBytes)} GB used` : "";
  return `waits for memory: the host has ${figure(sample.availableBytes)} GB available and keeps ${figure(floor)} GB free${swap}`;
}
