import type { RosterListing } from "./queue-write.types.ts";
import type { Stance } from "./stance-declaration.types.ts";

/** What queueOrLose takes. */
export type QueueOrderInput = { label: string; text: string; why: string; agents: RosterListing; path: string; stance?: Stance; sender: string | null; };

/** What queuedWarning takes. */
export type QueuedWarningInput = { id: string; label: string; why: string; };

/** What holdFyi takes. */
export type HoldFyiInput = { label: string; text: string; agents: RosterListing; path: string; stance: Stance; sender: string | null; };
