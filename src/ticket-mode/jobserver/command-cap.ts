// @ts-check
/**
 * A command `budget run` starts in a run is held to its lease (HEY-294): its scope gets `MemoryMax` of the lease and some headroom, no swap, and ends whole when it grows past that. It is stopped, not slowed: `MemoryHigh`
 * can leave a runaway crawling just under the limit while it holds its lease. With swap, a runaway fills the disk queue before it is stopped, which is what stalled the host.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { BYTES_PER_GB, gigabytes } from "./budget.ts";

const LEAST_HEADROOM = 2 * BYTES_PER_GB;
const MOST_HEADROOM = 4 * BYTES_PER_GB;

/** A peak this near the cap reached it: the kernel refuses a charge that would pass the cap, so the peak can stand a little under it. */
const REACHED = 0.95;

const SETTLE_TRY_MS = 100;
const SETTLE_TRIES = 20;

/** What reads and changes a unit on the machine: `systemctl --user` with `args`, answering its stdout and rejecting with what it said, and a wait. */
export type UnitControl = Readonly<{ systemctl: (args: readonly string[]) => Promise<string>; pause?: (ms: number) => Promise<unknown> }>;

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
    const present = (await shown(control, scope, ["MemoryMax"])).MemoryMax;
    if (present === "infinity" || Number(present) >= wanted) return;
    await control.systemctl(["set-property", "--runtime", scope, `MemoryMax=${wanted}`]);
  });
  return raised.ok ? null : messageOf(raised.error);
}

/** The command `budget run` started: its name, its scope, and what it leased, which is null for an elastic one, whose lease may have changed. */
export type Capped = Readonly<{ name: string; scope: string; leasedBytes: number | null }>;

/** Why the command of `capped`, which ended killed, was stopped, read from its scope through `control`, which then forgets a failed scope; null when memory did not stop it or the scope cannot be read. */
export async function stoppedWords(control: UnitControl, capped: Capped): Promise<string | null> {
  const read = await attemptAsync(() => settled(control, capped.scope));
  if (!read.ok) return null;
  const unit = read.value;
  if (unit.ActiveState === "failed") await attemptAsync(() => control.systemctl(["reset-failed", capped.scope]));
  return unit.Result === "oom-kill" ? oomWords(capped, { peak: Number(unit.MemoryPeak), cap: Number(unit.MemoryMax) }) : null;
}

/** The properties of `scope` once it has ended, read through `control`, or as they are once `tries` of them reach {@link SETTLE_TRIES}. */
async function settled(control: UnitControl, scope: string, tries = 0): Promise<Record<string, string>> {
  const unit = await shown(control, scope, ["ActiveState", "Result", "MemoryPeak", "MemoryMax"]);
  if (unit.ActiveState === "failed" || unit.ActiveState === "inactive" || tries >= SETTLE_TRIES) return unit;
  await (control.pause ?? sleep)(SETTLE_TRY_MS);
  return settled(control, scope, tries + 1);
}

/** The `properties` of `scope`, by name, read through `control`. */
async function shown(control: UnitControl, scope: string, properties: readonly string[]): Promise<Record<string, string>> {
  const text = await control.systemctl(["show", scope, `--property=${properties.join(",")}`]);
  return Object.fromEntries(text.split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
}

/** What an `oom-kill` of a command says, given its `name` and what it `leasedBytes`, with the `peak` it reached and the `cap` it had; null when either is not a number. PURE. */
function oomWords({ name, leasedBytes }: Capped, { peak, cap }: Readonly<{ peak: number; cap: number }>): string | null {
  if (!Number.isFinite(peak) || !Number.isFinite(cap)) return null;
  if (peak < cap * REACHED) return `budget: ${name} was stopped by the kernel at ${gigabytes(peak)}: the host was out of memory`;
  const lease = leasedBytes === null ? ", its lease and headroom" : ` (${gigabytes(leasedBytes)} leased and ${gigabytes(cap - leasedBytes)} of headroom)`;
  return `budget: ${name} was stopped: it grew past ${gigabytes(cap)}${lease}. Find what grows, start fewer jobs, or name what it takes with --memory=<size>`;
}
