import type { MergedPullsRepository } from "../../plugins/contracts/code-host-merged-pulls.types.ts";

/** Merges a figure of quality cannot be known from, and what it says of why. */
export type UnknownCase = { name: string; pulls: readonly MergedPullsRepository[] | null; why: RegExp };

/** Merges of which part does not say what it follows: what stands beside the repository read whole. */
export type PartlyReadCase = { name: string; unread: readonly MergedPullsRepository[] };
