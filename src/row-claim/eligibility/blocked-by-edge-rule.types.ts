import type { gh } from "../../merge-guard/lookups.ts";

/** A row as its `blockedBy` edge reads it: the nodes of the edge, each with its number and state. */
export type BlockedByEdgeRow = { blockedBy?: { nodes?: { number?: number; state?: string; }[]; }; };

/** How the edge lookup runs: the `gh` it runs through, and the repository the row lives in. */
export type BlockedByEdgeLookup = { run?: typeof gh; repo?: string; };

/** How the refusal is worded: the repository its blockers are in, for a keyed tracker. */
export type BlockedByEdgeWording = { repo?: string; };
