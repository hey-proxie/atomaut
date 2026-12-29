import type { GhRun } from "../checkout-commands.types.ts";
import type { DatedPull, TouchingPull } from "./conflict-metrics.types.ts";
import type { MergedPull } from "./merge-reconciliation.types.ts";

/** The options of a listing: the gh call it is read through, when one is handed in. */
export type ListingDependencies = { run?: GhRun; };

/** A pull request of a window read, as the conflict metrics read it. */
export type PullRow = MergedPull & DatedPull & TouchingPull & { updatedAt?: string; closedAt?: string };
