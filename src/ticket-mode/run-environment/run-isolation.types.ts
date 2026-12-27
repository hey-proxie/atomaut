import type { Budget } from "./bounded-removal.ts";
import type { PoolContext } from "../pool/pool-context.ts";
/** What is known of a directory no held run owns: its queue run is over or its session is gone (`ended`), its session is listed (`listed`), or herdr could not be asked and so nothing is known (`unknown`). */
export type Fate = "ended" | "listed" | "unknown";

/** The sweep of the run directories under a base: the pool, the base, the names left to look at, the sessions herdr lists (null when it could not be asked), and the removals left. */
export type UnownedRunsOptions = { context: PoolContext; base: string; names: string[]; sessions: Set<string> | null; budget: Budget; };

/** One run directory the sweep looks at, with what the names say of it (its fate) and the removals left. */
export type RunDirectoryOptions = { context: PoolContext; base: string; name: string; fate: Fate; budget: Budget; };

/** One run directory that may be removed when its run has ended, and the removals left. */
export type RunEndedOptions = { context: PoolContext; base: string; name: string; budget: Budget; };

/** The removal that failed: the error it threw, and the directory it was for. */
export type NoteRemovalFailureOptions = { error: unknown; base: string; name: string; };

/** The options of a test's sweep context: the clock, and the sessions herdr lists (null when it lists none). */
export type SweepContextOptions = Readonly<{ now: number; listed?: readonly string[]; refused?: boolean; legacyRoot?: string }>;

/** A test's base with a backlog in it, and the ended run's directory that holds the backlog. */
export type Backlog = { base: string; directory: string };

/** A step a test runs while standard error is taken. */
export type WatchedStep = () => Promise<void>;
