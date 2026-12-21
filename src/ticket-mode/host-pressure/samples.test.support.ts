/** A host that is made up, for the jobserver's tests: calm and roomy unless a test says otherwise. */
import type { HostSample, ScopeSample } from "./sample.ts";

export const GB = 1024 ** 3;

/** Stall figures of `some` and `full` percent over the last 10 seconds. */
export const stall = (some: number = 0, full: number = 0): HostSample["psi"]["cpu"] => ({ some: { avg10: some, avg60: some }, full: { avg10: full, avg60: full } });

/** What a made-up host keeps free (HEY-249, `jobserver/floor.ts`): a test states the memory it has to give as an amount over it. */
export const FLOOR = 4 * GB;

/** The memory of the made-up host. */
const MEMORY = { totalBytes: 32 * GB, availableBytes: 24 * GB + FLOOR, swapTotalBytes: 8 * GB, swapFreeBytes: 8 * GB };

/** A calm host of 16 cores with 24 GB to give over its floor, of 32, with `over` in place of what it names. */
export function hostSample(over: Partial<HostSample> = {}): HostSample {
  return { ...MEMORY, at: 0, psi: { memory: stall(), cpu: stall(), io: stall() }, load: 1, cores: 16, scopes: [], services: [], ...over };
}

/** A scope by its run's `unit`, its `scope` name and the `bytes` it uses, with `over` for anything else it names. */
export function scopeSample({ unit, scope, bytes, ...over }: Pick<ScopeSample, "unit" | "scope" | "bytes"> & Partial<ScopeSample>): ScopeSample {
  return { scope, unit, bytes, peakBytes: bytes, cpuUsec: null, swapBytes: 0, ...over };
}
