/** The shapes only `held-cores.ts` makes, and what a test of break-check gives it. */
import type { Clock, CopyShare, Say } from "./index.types.ts";

/** The cores the lease may have under way now, told the `running` cores of the copies and the most `jobs` it can use, where the lease names it. */
export type AskShare = (running: number, jobs: number | undefined) => Promise<number>;

/** How the lease is asked: left out, the board, at most once every 5 seconds by the machine's clock. */
export type Shares = Readonly<{ ask?: AskShare; everyMs?: number; now?: Clock }>;

/** What the cores held are worked out from: the `environment` of the share, and the most `copies` that run at once. */
export type HeldCoresSetup = Shares & Readonly<{ environment: NodeJS.ProcessEnv; copies: number; say: Say }>;

/** One copy's part of the cores held, which `release` gives back. */
export type CopyPart = CopyShare & Readonly<{ release: () => void }>;

/** Take a copy's part before it starts. */
export type TakePart = () => Promise<CopyPart>;

/** Told that a copy's cores are free again. */
export type Freed = () => void;

/** A lease held at first at `started` cores, of which it can use `most` (left out, 4; 0 for none named), shared among `copies`. */
export type MadeUpLease = Readonly<{ started: number; most?: number; copies?: number }>;
