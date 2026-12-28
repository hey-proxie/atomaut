import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";

/** The part of a run's local settings file that the stop hooks are read from. */
export type SessionHooks = { hooks: { PostToolUse: { matcher: string }[] } };

/** The local settings file of a run, as the hooks test reads it. */
export type LocalSettings = { hooks: Record<string, unknown> };

/** The model a run's local settings file names. */
export type ModelSettings = { model: string };

/** A tracker that fails a number of reads, and counts them. */
export type FlakyTracker = { tracker: TicketSource; reads: () => number };
