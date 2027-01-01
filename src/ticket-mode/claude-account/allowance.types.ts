import type { SpentAllowance } from "../../accounts/account-limit-message.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** A run held on a spent Claude allowance: the message, when the allowance returns (ms), and when the board first held the run (ms). */
export type AllowanceHold = NonNullable<Entry["allowance"]>;

/**
 * What the board can tell of a run's allowance: `spent`, with the message and its reset; `clear`, read and not out of allowance; or `unknown`, because what it would be read from
 * cannot be read. `unknown` is not `clear`: a hold is kept through it, and dropped only on a read that says the allowance is not spent.
 */
export type AllowanceRead = Readonly<{ state: "spent"; spent: SpentAllowance }> | Readonly<{ state: "clear" }> | Readonly<{ state: "unknown" }>;

/**
 * What was last read of one transcript: its size and time, and what its last conversation entry said, the allowance it said was spent and when, or null when its tail holds no entry
 * that can be read (a cut or half-written line, or bookkeeping alone), which says nothing either way.
 */
export type TranscriptRead = Readonly<{ size: number; mtimeMs: number; said: Readonly<{ spent: SpentAllowance | null; at: number; role: string; unanswered?: true }> | null }>;

/** What one pool remembers of its workers' transcripts: where each session's is (a session's file does not move), when one was last looked for and not found, and what was last read of each. */
export type TranscriptMemory = Readonly<{ paths: Map<string, string>; misses: Map<string, number>; reads: Map<string, TranscriptRead> }>;

export type TranscriptSearch = Readonly<{ context: PoolContext; id: string; paths: Map<string, string>; misses: Map<string, number> }>;

export type ResumeDue = Readonly<{ entry: Entry; hold: AllowanceHold; seen: string; now: number; last: number | undefined }>;

/** Where a run is in herdr and what herdr says its agent is doing. */
export type RunSeen = { place: RunPlace; seen: string };

/** The spent allowance a run is held on, and the clock the hold is set at. */
export type SpentHold = { spent: SpentAllowance; now: number };

/** A queue as a requeue leaves it, read for the entries it holds: each one's phase, and its allowance when it has one. */
export type RequeuedQueue = { entries: readonly { phase: string; allowance?: unknown }[] };
