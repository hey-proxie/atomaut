import type { Run } from "./code-host-reads.types.ts";

/** A pull request read by its number and repository, through the optional `gh` runner. */
export type PullRead = { number: string; repo: string; run?: Run; };

/** A pull request read whose failure is said through a line seam. */
export type PullReadWithError = PullRead & { error: (line: string) => void; };

/** A pull request read whose failure may be said through a line seam. */
export type ArmedReadInput = PullRead & { error?: (line: string) => void; };

/** What one read of a pull request returns: its labels, body, state and author, or the failure of the read. */
export type PullView = { labels: string[] | null; prBody: string | null; state: string | null; author?: string | null; failure: string | null; };

/** A pull request whose read failed, with the message of the failure. */
export type UnreadPrInput = { number: string; failure: string; error: (line: string) => void; };
