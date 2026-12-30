import type { Readers } from "../../placeholders.types.ts";
import type { WalkDependencies } from "../walk.types.ts";

/** The line a command prints: `say` is what the command prints. A refusal is a value and not a throw, and nothing is written when it happens. */
export type Outcome = { outcome: "done" | "already" | "refused"; say: string };

/** What a watch list is given: the ledger it keeps, the readers that read a thing's state, and the clock. */
export type Ports = { ledger: WalkDependencies["ledger"]; readers: Readers; now: () => number };

/** One active watch as `watch list` shows it. */
export type WatchListing = { thing: string; label: string; since: string; messageRef: string; };
