import type { SliceDirectory } from "../host-pressure/host-readings/run-processes.types.ts";
import type { ScopeSample } from "../host-pressure/sample.types.ts";
import type { Scope } from "../jobserver/budget-command.types.ts";
import type { Ledger, Share } from "../jobserver/index.types.ts";

/** What writing a review's cap reads and does: the runs' slice, its files, the user manager and the log. A test may give a smaller `baseBytes`. */
export type CapSeams = Readonly<{
  sliceDir: SliceDirectory;
  read: (path: string) => Promise<string>;
  busctl: (commandArguments: readonly string[]) => Promise<void>;
  log: (line: string) => void;
  baseBytes?: number;
}>;

/** What the caps are worked out from: the runs' scopes, the leases, and whether the commands of before a restart have had their time to tell of theirs. */
export type CapLook = Readonly<{ scopes: readonly Pick<ScopeSample, "scope" | "unit">[]; leases: Ledger; isSettled: boolean }>;

/** A scope's cap, `Infinity` for none, and whether it may not swap. */
export type ScopeMemory = Readonly<{ capBytes: number; isSwapless: boolean }>;

/** What a review's command that ended badly says of its scope's kills: the counts of `memory.events` before and after it, its cap, and what its lease adds to it, null with no lease of the board's. */
export type ReviewEnd = Readonly<{ before: MemoryKills | null; after: MemoryKills | null; capBytes: number; leaseBytes: number | null }>;

/** How often a cgroup reached its limit (`oom`) and how many of its processes were killed for memory (`killed`). */
export type MemoryKills = Readonly<{ oom: number; killed: number }>;

/** Whether a command of `budget run` is a review's, and the scope of its own, if any. */
export type HeldInReview = Readonly<{ isReview?: true; scope: Scope | null }>;

/** A command that its review's cap holds: once it has `ended` under `share`, the line that says the cap stopped it, or null. */
export type ReviewCommand = Readonly<{ stopWords: (name: string, share: Share, ended: number) => string | null }>;

/** A command of a review that has `ended` under its `share`. */
export type EndedCommand = Readonly<{ name: string; share: Share; ended: number }>;

/** What was read of a review's scope around a command: its kills before and after, and its cap now, null for one that cannot be read. */
export type ReviewReading = Readonly<{ before: MemoryKills | null; after: MemoryKills | null; capBytes: number | null }>;

/** The cap a scope should have, and whether the board has settled, so that it may be lowered to it. */
export type WantedCap = Readonly<{ wanted: number; isSettled: boolean }>;

/** The host a test of the hand-over shows: its time, and `broken` when its pressure cannot be read. */
export type HandedHost = Readonly<{ clock: number; broken?: true }>;
