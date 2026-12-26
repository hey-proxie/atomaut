// @ts-check
/**
 * A command `budget run` starts in a run is held to its lease (HEY-294): its scope gets `MemoryMax` of the lease and some headroom, no swap, and ends whole when it grows past that. It is stopped, not slowed: `MemoryHigh`
 * can leave a runaway crawling just under the limit while it holds its lease. With swap, a runaway fills the disk queue before it is stopped, which is what stalled the host.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { BYTES_PER_GB, gigabytes } from "./budget.ts";
import type { UnitControl } from "./index.types.ts";
import type { Capped, PeakAndCap, ScopeEnd } from "./command-cap.types.ts";

const LEAST_HEADROOM = 2 * BYTES_PER_GB;
const MOST_HEADROOM = 4 * BYTES_PER_GB;

/** A peak this near the cap reached it: the kernel refuses a charge that would pass the cap, so the peak can stand a little under it. */
const REACHED = 0.95;

const SETTLE_TRY_MS = 100;
const SETTLE_TRIES = 20;
const SETTLED_PROPERTIES = ["ActiveState", "Result", "MemoryPeak", "MemoryMax"];


/** What a lease of `leaseBytes` may grow past itself: half of it, but at least 2 GB and at most 4 GB. PURE. */
const headroomOf = (leaseBytes: number): number => Math.min(Math.max(Math.round(leaseBytes / 2), LEAST_HEADROOM), MOST_HEADROOM);

/** The `MemoryMax` of a command that leased `leaseBytes`. PURE. */
export const capOf = (leaseBytes: number): number => leaseBytes + headroomOf(leaseBytes);

/** The `systemd-run` arguments that hold a scope to `capBytes`: no swap, and all of its processes end when one is killed for memory. PURE. */
export const capArguments = (capBytes: number): string[] => [`MemoryMax=${capBytes}`, "MemorySwapMax=0", "OOMPolicy=kill"].flatMap((property) => ["-p", property]);

/** Raise the cap of `scope` to the one a lease of `leaseBytes` has, through `control`, and never lower it. Answers why it could not, or null. It reads, then writes: a command asks its share one call at a time. */
export async function raiseCap(control: UnitControl, scope: string, leaseBytes: number): Promise<string | null> {
  const raised = await attemptAsync(async () => {
    const wanted = capOf(leaseBytes);
    const shownNow = await shown(control, scope, ["MemoryMax"]);
  const present = shownNow.MemoryMax;
    if (present === "infinity" || Number(present) >= wanted) return;
    await control.systemctl(["set-property", "--runtime", scope, `MemoryMax=${wanted}`]);
  });
  return raised.ok ? null : messageOf(raised.error);
}


/** Why the command of `capped`, which ended killed, was stopped, read from its scope through `control`; null when memory did not stop it or its scope cannot be read. */
export async function stoppedWords(control: UnitControl, capped: Capped): Promise<string | null> {
  const end = await scopeEnd(control, capped.scope);
  return end?.result === "oom-kill" ? oomWords(capped, { peak: end.peakBytes, cap: end.capBytes }) : null;
}

/** How the ended scope `scope` ended, read through `control`, which then forgets a failed one; null when it cannot be read. */
export async function scopeEnd(control: UnitControl, scope: string): Promise<ScopeEnd | null> {
  const read = await attemptAsync(() => settled(control, scope));
  if (!read.ok) return null;
  const unit = read.value;
  if (unit.ActiveState === "failed") await attemptAsync(() => control.systemctl(["reset-failed", scope]));
  return { result: unit.Result ?? "", peakBytes: Number(unit.MemoryPeak), capBytes: Number(unit.MemoryMax) };
}

/** The properties of `scope` once it has ended, read through `control`, or as they are once {@link SETTLE_TRIES} reads have been made. */
async function settled(control: UnitControl, scope: string): Promise<Record<string, string>> {
  let unit = await shown(control, scope, SETTLED_PROPERTIES);
  for (let tries = 0; !(unit.ActiveState === "failed" || unit.ActiveState === "inactive") && tries < SETTLE_TRIES; tries += 1) {
    await (control.pause ?? sleep)(SETTLE_TRY_MS);
    unit = await shown(control, scope, SETTLED_PROPERTIES);
  }
  return unit;
}

/** The `properties` of `scope`, by name, read through `control`. */
async function shown(control: UnitControl, scope: string, properties: readonly string[]): Promise<Record<string, string>> {
  const text = await control.systemctl(["show", scope, `--property=${properties.join(",")}`]);
  return Object.fromEntries(text.split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
}

/** What an `oom-kill` of a command says, given its `name` and what it `leasedBytes`, with the `peak` it reached and the `cap` it had; null when either is not a number. PURE. */
function oomWords({ name, leasedBytes }: Capped, { peak, cap }: PeakAndCap): string | null {
  if (!Number.isFinite(peak) || !Number.isFinite(cap)) return null;
  if (peak < cap * REACHED) return `budget: ${name} was stopped by the kernel at ${gigabytes(peak)}: the host was out of memory`;
  const lease = leasedBytes === null ? ", its lease and headroom" : ` (${gigabytes(leasedBytes)} leased and ${gigabytes(cap - leasedBytes)} of headroom)`;
  return `budget: ${name} was stopped: it grew past ${gigabytes(cap)}${lease}. Find what grows, start fewer jobs, or name what it takes with --memory=<size>`;
}
