import type { Dir } from "node:fs";

import type { PoolContext } from "../pool/pool-context.ts";
import type { Budget } from "./bounded-removal.ts";
import type { EmptierState } from "./set-aside-emptier.types.ts";

/** Where the sweep looks and as whom: the directory (`/tmp`), the user whose entries it takes (the process's own when absent), and the `/proc` it asks which entries are open (the machine's when absent). */
export type LegacyTemporary = Readonly<{ root: string; uid?: number; procRoot?: string }>;

/** What the pool remembers of the sweeps between passes: how far into the directory the last pass of `/tmp` got, the half-removed trees to finish first, and the emptier of the set-aside run directories. */
export type LegacySweepState = { skip: number; doomed: string[]; emptier?: EmptierState };

/** What one pass has to hand a removal: the config, the clock and the budget, and the open entries, asked for once and only when an entry is there to take. */
export type Pass = { config: LegacyTemporary; uid: number; dev: number; now: number; budget: Budget; isKept: KeptName; open: OpenEntriesRead; guard: (path: string) => string };

/** One directory stream of `/tmp`, as `opendir` gives it. */
export type DirectoryStream = Dir;

/** One pass over `/tmp`: the pool, the config it sweeps by, the user whose entries it takes, and the budget left. */
export type LegacySweepOptions = { context: PoolContext; config: LegacyTemporary; uid: number; budget: Budget };

/** The open entries of a legacy directory, asked for when a pass needs them. */
export type OpenEntriesRead = () => Promise<Set<string> | null>;

/** The open entries of a legacy directory as they were read once, kept for the rest of the pass. */
export type OpenEntriesMemo = { open: Set<string> | null };

/** The fields of a stand-in stat a test can change; the rest are as an ordinary file of the user's own. */
export type InfoOverrides = Partial<{ uid: number; dev: number; mtimeMs: number; file: boolean; dir: boolean; link: boolean }>;

/** The pool's deps that a test sets the legacy directory on. */
export type PoolLegacyDependencies = { legacyTmp: LegacyTemporary };

/** A step run while a directory has a mode that the test restores after it. */
export type ModeStep = () => Promise<void>;

/** The mode of the folder a set-aside tree holds, and the directory outside it that its symlink points at. */
export type LockedTree = { mode: number; outside: string };

/** Whether an entry of the swept directory is one a run owns, which the legacy sweep never takes. */
export type KeptName = (name: string) => boolean;
