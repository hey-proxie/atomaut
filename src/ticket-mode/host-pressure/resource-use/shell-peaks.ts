// @ts-check
/**
 * The peaks an earlier release learnt from a waiting shell (HEY-584): it read only the lease's own scope, so a command that works in another one was learnt at next to nothing. The file does not keep what was named, so they are
 * found when an ask names its memory: the peaks of a key whose largest unmarked one is under a tenth of that are dropped. A peak marked `whole`, made of the process tree, is never dropped. PURE.
 */
import type { Ask } from "../../jobserver/index.types.ts";
import { commandKey, learntKey } from "./peaks.ts";
import type { Peak, Peaks } from "./peaks.types.ts";
import type { DroppedKey, Named, Sifted } from "./shell-peaks.types.ts";

const SMALL = 0.1;

/** `peaks` less what `ask`, which names its memory, shows to be a waiting shell's, under its name and under what it is. PURE. */
export function withoutShellPeaks(peaks: Peaks, ask: Ask): Sifted {
  const named = ask.memoryBytes;
  if (named === undefined) return { peaks, dropped: [] };
  const keys = [commandKey(ask.name), ...(ask.command === undefined ? [] : [learntKey(ask.command)])];
  const dropped = keys.flatMap((key) => smallOf(peaks, key, { named, jobs: ask.jobs }));
  if (dropped.length === 0) return { peaks, dropped };
  const lost = new Set(dropped.map((each) => each.key));
  const kept = Object.entries(peaks).map(([key, of]) => [key, lost.has(key) ? of.filter((peak) => peak.whole === true) : of] as const);
  return { peaks: Object.fromEntries(kept.filter(([, of]) => of.length > 0)), dropped };
}

/** `key` with the figures that show its unmarked ones of `peaks` to be too small for what was `named` with `jobs`, or none. PURE. */
function smallOf(peaks: Peaks, key: string, { named, jobs }: Named): DroppedKey[] {
  const compared = (peaks[key] ?? []).filter((peak) => peak.whole !== true).map((peak) => figuresOf(peak, named, jobs));
  if (compared.length === 0 || compared.some((each) => each.largestBytes >= each.namedBytes * SMALL)) return [];
  const [largest] = compared.toSorted((a, b) => b.largestBytes / b.namedBytes - a.largestBytes / a.namedBytes);
  return [{ key, ...largest }];
}

/** What `peak` and what was `named` are compared by: for one job where both it and the ask's `jobs` are said. PURE. */
function figuresOf(peak: Peak, named: number, jobs: number | undefined): Omit<DroppedKey, "key"> {
  const made = peak.jobs ?? 0;
  if (jobs === undefined || made <= 0) return { largestBytes: peak.memoryBytes, namedBytes: named, isPerJob: false };
  return { largestBytes: peak.memoryBytes / made, namedBytes: named / jobs, isPerJob: true };
}
