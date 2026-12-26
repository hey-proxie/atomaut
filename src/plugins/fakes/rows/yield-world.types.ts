/** A row a claim names: its number, and the files its claim holds. */
export type YieldClaim = { number: number; files: string[]; };

/** The rows, labels and pull requests a yield test sets up before the chairman's turn. */
export type YieldWorld = {
  /** rows carrying the label, with who added it last (`null`: the history cannot be read) */
  labelled?: Record<number, string | null>;
  claimed?: YieldClaim[];
  prs?: { number: number; path: string; closes?: number; }[];
  blockedBy?: number[];
  claimedUnreadable?: boolean;
};

/** The seed a yield test gives the world: the asker's number, the tracker and the other repository, the body of a row, and the asker's files. */
export type YieldSeed = { asker: number; tracker: string; otherRepo: string; bodyOf: (...files: string[]) => string; askerFiles: string };

/** The world of one row a yield test holds: the world, the seed it is held from, and the claim the row carries, if any. */
export type YieldRowInput = { world: YieldWorld; seed: YieldSeed; claim?: YieldClaim };
