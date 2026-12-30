/** The shapes of the cores a check holds and how they are shared out, and what a test of break-check gives `held-cores.ts`. */
import type { ReadCopy } from "../copies/copy-use.types.ts";
import type { Clock, Say } from "../index.types.ts";

/** The cores the lease may have under way now, told the `running` cores of the copies and the most `jobs` it can use, where the lease names it. */
export type AskShare = (running: number, jobs: number | undefined) => Promise<number>;

/**
 * How the lease is asked: left out, the board, at most once every 5 seconds by the machine's clock. And how the copies are looked at (HEY-533): left out, every 5 seconds by their scopes' files,
 * on a timer of `every`, which answers what stops it.
 */
export type Shares = Readonly<{ ask?: AskShare; everyMs?: number; now?: Clock; lookEveryMs?: number; read?: ReadCopy; every?: Every }>;

export type Every = (ms: number, look: () => void) => () => void;

/** What the cores held are worked out from: the `environment` of the share, and the most `copies` that run at once. */
export type HeldCoresSetup = Shares & Readonly<{ environment: NodeJS.ProcessEnv; copies: number; say: Say }>;

/** One copy's part of the cores held, which `release` gives back. */
export type CopyPart = CopyShare & Readonly<{ release: () => void }>;

/** A copy of one of the jobs the check started with, or a further one, started because the others only wait. */
export type CopyKind = "first" | "further";

/** Take a copy's part before it starts. */
export type TakePart = (kind?: CopyKind) => Promise<CopyPart>;

/** What copies that only wait take of the lease: the `cores` that cover them, and whether that `isAllItCanUse`, since no more can be started. */
export type Cover = Readonly<{ cores: number; isAllItCanUse: boolean }>;

/**
 * The cores held: `take` takes a copy's part, `cores` says how many there are, `room` how many the lease had when it was last told its whole `--jobs`, `look` is told what waiting copies take of them, or null while they
 * compute, `shrink` asks the lease down to few cores, and `settle` leaves the lease as it was named.
 */
export type Held = Readonly<{ take: TakePart; cores: () => number; room: () => number; look: (cover: Cover | null) => Promise<void>; shrink: () => Promise<void>; settle: () => Promise<void> }>;

/** Told that a copy's cores are free again. */
export type Freed = () => void;

/** A lease held at first at `started` cores, of which it can use `most` (left out, 4; 0 for none named), shared among `copies`. */
export type MadeUpLease = Readonly<{ started: number; most?: number; copies?: number }>;

/** A lease of a test whose copies can be told they wait. */
export type WaitingLease = Readonly<{ most?: number; copies?: number; isFixed?: boolean; jobs?: number }>;

/** A copy's share of the cores break-check holds: the quota of its scope, and what its environment is told. */
export type CopyShare = Readonly<{ quotaPercent: number; told: NodeJS.ProcessEnv }>;

/** What is asked of `budget run`: room for `most` runs at once, each limited to `memoryBytes`. */
export type Wanted = Readonly<{ memoryBytes: number; most: number }>;
