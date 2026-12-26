import type { RepositoryKey } from "../review/review-attribution.types.ts";

/** The seams of `withWaitingEdges`: where its memory lives, and the repository its open rows are read in. */
export type WaitingEdgesSeams = { directory?: string; rowsRepository?: string; };

/** A pull request as the waiting edges read it: its repository key, its number and its head sha. */
export type StampedPr = { repoKey?: RepositoryKey; number: number | string; headRefOid?: string | null; };

/** What `stampWaits` is handed: the seams, with the memory's directory and the open rows it reads edges from. */
export type StampSeams = WaitingEdgesSeams & { directory: string; openRows: any[]; };
