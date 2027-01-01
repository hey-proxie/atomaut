// @ts-check
/**
 * A command `budget run` starts in a run is held to its lease (HEY-294): its scope gets `MemoryMax` of the lease and some headroom, no swap, and ends whole when it grows past that. It is stopped, not slowed: `MemoryHigh`
 * can leave a runaway crawling just under the limit while it holds its lease. With swap, a runaway fills the disk queue before it is stopped, which is what stalled the host.
 *
 * EVERY COMMAND THAT ENDS KILLED IS TOLD SOMETHING (HEY-483). systemd before 256 removes a failed scope's cgroup without saving its `MemoryPeak`, so a first read that comes after that finds none. The parent slice
 * stays, and the `oom` count of its `memory.events` rises when a cgroup below it hits its own limit (a host out of memory raises `oom_kill` only), so a rise stands for the missing peak. KNOWN LIMIT: if the peak is
 * missing, the host ran out of memory, and anything else under the slice (or the slice itself) hit a limit during this one's life, the line names the cap wrongly, and the next try is given more memory than it needs.
 *
 * A COMMAND STOPPED FOR MEMORY CAN END WITH 143. systemd also sends SIGTERM to a scope after the kernel killed a process of it, and that can reach the command before the kernel's SIGKILL does. `budget run` answers 137 for it, as for
 * any other stop, when the scope says `oom-kill`.
 *
 * A STOPPED COMMAND'S FAILED SCOPE IS FORGOTTEN (HEY-467), after the board is told of the stop, so clearing it never loses why it ended.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { BYTES_PER_GB, gigabytes } from "../budget.ts";
import type { NextAllowed, UnitControl } from "../index.types.ts";
import type { CanScope, Capped, PeakAndCap, ScopeEnd, TellStopped } from "./command-cap.types.ts";

const LEAST_HEADROOM = 2 * BYTES_PER_GB;
const MOST_HEADROOM = 4 * BYTES_PER_GB;

/** A peak this near the cap reached it: the kernel refuses a charge that would pass the cap, so the peak can stand a little under it. */
const REACHED = 0.95;

/** The out-of-memory score of a command that has no scope of its own: above its pane (500) and the board (100), so that in a review at its cap the command is stopped and not the reviewer (HEY-610). */
export const UNSCOPED_OOM_SCORE = 1000;

const SETTLE_TRY_MS = 100;
const SETTLE_TRIES = 20;
/** A command killed for memory is waited for longer, 10 seconds: a scope that settles after its `budget run` has gone stays failed. */
const STOP_SETTLE_TRIES = 100;
const SETTLED_PROPERTIES = ["LoadState", "ActiveState", "Result", "MemoryPeak", "MemoryMax"];

/** The flag that has `systemd-run` pass the command's arguments as they are. From 254 it replaces `${NAME}` in them, so a shell script given whole lost its own variables; an older one replaces nothing and refuses the flag. */
const VERBATIM_FLAG = "--expand-environment=no";

/** The `systemd-run` arguments that keep a command's words as given: the flag, where `canScope` says `systemd-run` takes it. */
export const verbatimArguments = async (canScope: CanScope): Promise<string[]> => ((await canScope([VERBATIM_FLAG])) ? [VERBATIM_FLAG] : []);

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


/** Why the command of `capped`, which ended killed, was stopped, read from its scope through `control`: the reason, or else what could not be read. `tell` is told of a stop at the cap, and only then is a failed scope forgotten. */
export async function stoppedWords(control: UnitControl, capped: Capped, tell: TellStopped = async () => null): Promise<string> {
  const read = await attemptAsync(() => settled(control, capped.scope, STOP_SETTLE_TRIES));
  if (!read.ok) return unknownWords(capped.name, `its scope could not be read (${messageOf(read.error)})`);
  const words = await endWords(capped, read.value, tell);
  if (read.value.ActiveState === "failed") await forget(control, capped.scope);
  return words;
}

/** What the properties of `unit`, the scope of the killed command `capped`, say of why it was killed, `tell` being told of a stop at the cap. */
async function endWords(capped: Capped, unit: Record<string, string>, tell: TellStopped): Promise<string> {
  const { name } = capped;
  if (unit.LoadState === "not-found") return unknownWords(name, "systemd has already forgotten its scope");
  const { result, peakBytes, capBytes } = endOf(unit);
  if (result === "oom-kill") return oomWords(capped, { peak: peakBytes, cap: capBytes }, tell);
  if (!hasEnded(unit)) return unknownWords(name, `its scope was still ${unit.ActiveState} after ${(STOP_SETTLE_TRIES * SETTLE_TRY_MS) / 1000} seconds`);
  return `budget: ${name} was killed (exit code 137), and systemd does not say it was for memory (Result=${result})`;
}

/** The line for a command `name` that ended killed, when `why` it was killed cannot be known. PURE. */
const unknownWords = (name: string, why: string): string => `budget: ${name} was killed (exit code 137), and why is not known: ${why}`;

/** The line for a command `name` that ended killed and was held to no memory cap. PURE. */
export const uncappedWords = (name: string): string => unknownWords(name, "it ran without a memory cap");

/** The line for a command `name` that was killed for memory in `scope`, which held it to no cap; the failed scope is forgotten through `control`. */
export async function uncappedOomWords(control: UnitControl, scope: string, name: string): Promise<string> {
  await forget(control, scope);
  return `budget: ${name} was killed for memory (exit code 137), and it ran without a memory cap`;
}

/** The `oom` count in `events`, the text of a `memory.events` file, or null when there is no text or no such line. PURE. */
export function oomCountOf(events: string | null): number | null {
  const count = /^oom (\d+)$/m.exec(events ?? "")?.[1];
  return count === undefined ? null : Number(count);
}

/** The path of the slice that the cgroup at `path` is in, or null when it is in none. PURE. */
export const sliceOf = (path: string | null): string | null => /^.*\.slice(?=\/|$)/.exec(path ?? "")?.[0] ?? null;

/** Whether systemd says, through `control`, that a process of `scope` was killed for memory. It is read once: systemd sets the result before it signals the scope. */
export async function isOomKilled(control: UnitControl, scope: string): Promise<boolean> {
  const read = await attemptAsync(() => shown(control, scope, ["Result"]));
  return read.ok && read.value.Result === "oom-kill";
}

/** How the ended scope `scope` ended, read through `control`, which then forgets a failed one; null when it cannot be read. */
export async function scopeEnd(control: UnitControl, scope: string): Promise<ScopeEnd | null> {
  const read = await attemptAsync(() => settled(control, scope, SETTLE_TRIES));
  if (!read.ok) return null;
  if (read.value.ActiveState === "failed") await forget(control, scope);
  return endOf(read.value);
}

/** How a scope with the properties of `unit` ended. PURE. */
const endOf = (unit: Record<string, string>): ScopeEnd => ({ result: unit.Result ?? "", peakBytes: Number(unit.MemoryPeak), capBytes: Number(unit.MemoryMax) });

/** Have `control` forget the failed `scope`, trying once more when it is refused. */
async function forget(control: UnitControl, scope: string): Promise<void> {
  const reset = (): Promise<string> => control.systemctl(["reset-failed", scope]);
  const first = await attemptAsync(reset);
  if (!first.ok) await attemptAsync(reset);
}

/** Whether a scope in `ActiveState` has ended. PURE. */
const hasEnded = ({ ActiveState }: Record<string, string>): boolean => ActiveState === "failed" || ActiveState === "inactive";

/** The properties of `scope` once it has ended, read through `control`, or as they are once `most` more reads have been made. */
async function settled(control: UnitControl, scope: string, most: number): Promise<Record<string, string>> {
  let unit = await shown(control, scope, SETTLED_PROPERTIES);
  for (let tries = 0; !hasEnded(unit) && tries < most; tries += 1) {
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

/** Whether a `peak` reached the `cap` it had, so it was stopped by it and not by a host out of memory. PURE. */
export const isAtCap = ({ peak, cap }: PeakAndCap): boolean => peak >= cap * REACHED;

/** What an `oom-kill` of the command `capped` says, by the peak and cap in `figures`; with no peak, by the rise of its slice's `oom` count. `tell` is told of a stop at the cap. */
async function oomWords(capped: Capped, figures: PeakAndCap, tell: TellStopped): Promise<string> {
  const { name, oomRise } = capped;
  const { peak, cap } = figures;
  if (!Number.isFinite(cap)) return memoryUnknownWords(name, "its cap");
  if (Number.isFinite(peak)) return isAtCap(figures) ? capWords(capped, figures, tell) : `budget: ${name} was stopped by the kernel at ${gigabytes(peak)}: the host was out of memory`;
  if (oomRise === undefined) return memoryUnknownWords(name, "its peak memory and its slice's oom count");
  if (oomRise === 0) return `budget: ${name} was stopped by the kernel: the host was out of memory (systemd kept no peak for it)`;
  return capWords(capped, { peak: cap, cap }, tell);
}

/** The line for a command `name` killed for memory, when `what` says whether it reached its cap could not be read. PURE. */
const memoryUnknownWords = (name: string, what: string): string => `budget: ${name} was killed for memory (exit code 137), but ${what} could not be read, so whether it reached its cap is not known`;

/** What a stop of the command `capped` (its `name`, what it `leasedBytes`, `isLimitBooked`, `bookedBytes` and `isMemoryNamed`) at the `cap`, having reached `peak`, says, once `tell` has said what its next run is allowed. */
async function capWords({ name, leasedBytes, bookedBytes, isMemoryNamed, isLimitBooked }: Capped, { peak, cap }: PeakAndCap, tell: TellStopped): Promise<string> {
  const next = await tell({ peakBytes: peak, capBytes: cap });
  return `budget: ${name} was stopped: it grew past ${gigabytes(cap)}${leaseWords({ leasedBytes, bookedBytes, isLimitBooked }, cap)}. ${nextWords(next, { isMemoryNamed })}`;
}

/** What made up the `cap` of a command that leased `leasedBytes`: just its limit when `isLimitBooked`, which is what it booked but for one booked at less (`bookedBytes`), else that and headroom. PURE. */
function leaseWords({ leasedBytes, bookedBytes, isLimitBooked }: Pick<Capped, "leasedBytes" | "bookedBytes" | "isLimitBooked">, cap: number): string {
  if (isLimitBooked === true) return bookedBytes === undefined ? ", what it booked" : `, its limit (${gigabytes(bookedBytes)} booked)`;
  return leasedBytes === null ? ", its lease and headroom" : ` (${gigabytes(leasedBytes)} leased and ${gigabytes(cap - leasedBytes)} of headroom)`;
}

/** What to do after a stop, by what the `next` run is allowed, when the board said; `isMemoryNamed` says this run named its memory. PURE. */
function nextWords(next: NextAllowed | null, { isMemoryNamed }: Pick<Capped, "isMemoryNamed">): string {
  if (next === null) return "Find what grows, start fewer jobs, or name what it takes with --memory=<size>";
  const { nextBytes, isMost, isLimitBooked } = next;
  if (isMost) return `The host can give it no more than ${gigabytes(nextBytes)}: find what grows, or start fewer jobs`;
  const given = `is given ${gigabytes(nextBytes)} and stopped past ${gigabytes(isLimitBooked === true ? nextBytes : capOf(nextBytes))}`;
  if (isMemoryNamed === true) return `The next try without --memory ${given}; a --memory you name is kept as it is`;
  return `Run it again without --memory: the next try ${given}. If that is more than it should take, find what grows`;
}
