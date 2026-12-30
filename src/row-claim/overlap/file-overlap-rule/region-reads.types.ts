import type { GhRunner } from "../claim-b4-eligibility.types.ts";

/** A claimed row as the claim's own read gives it: its number, its Region entries and the rows blocking it. */
export type ClaimedRegion = { number: number; files: string[]; blockedBy: number[]; };

/** The options of the claimed-row read: the runner, the tracker and the root files Region entries are anchored to. */
export type ClaimedRegionsLookupOptions = { run?: GhRunner; repo?: string; rootFiles?: Set<string>; };

/** The root files of the tree that root-level Region entries are anchored to. */
export type RootFilesOption = { rootFiles?: Set<string>; };

/** An open row as the claimed-row reservation reads it: its number, labels, body and the rows blocking it. */
export type RegionRow = LooselyLabelled & { number?: unknown; body?: unknown; blockedBy?: { nodes?: { number?: unknown }[] } };

/** Anything with labels, each a name or an object naming it, as the code host answers them. */
export type LooselyLabelled = { labels?: readonly unknown[] };

/** A label given as an object with its name. */
export type NamedLabel = { name: unknown };
