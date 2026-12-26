import type { Entry, Outcome } from "./queue-entries-and-outcomes.ts";

/** How a lost run is queued again: ticket `key`, at `now`, for `why`, keeping the `fallbacks` the ticket has taken. */
export type LostRequeue = Readonly<{ key: string; now: number; why: "retry" | "fallback"; fallbacks: Entry["fallbacks"] }>;

/** A run's workspace and pane, and when the board re-adopted it. */
export type AdoptedPane = { workspace: string; pane: string; now: number };

/** A run that ended `crashed`. */
export type CrashedEntry = Entry & { outcome: Extract<Outcome, { kind: "crashed" }> };
