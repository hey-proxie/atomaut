/**
 * The types of the branch inventory: the counts of one read, the facts a branch is read as, and who owns it.
 */

/** The counts of one read of the branches: how many there were, and how each is classified. */
export type ReconcileCounts = { candidates: number; noOpenPR: number; merged: number; unmerged: number; };

/** A commit's sha and the time it was made. */
export type CommitStamp = { sha: string; at: string; };

/** The row a branch name gives, as the code host reads it. */
export type RowOfBranch = { number: number; state: string; labels: string[]; isPullRequest?: boolean; };

/** One event of a row's timeline: what happened, and the label it concerned, when one did. */
export type TimelineEvent = { event: string; label?: { name: string; }; };

/** The branch as read, with the row its name gives, or `null` when none was read. */
export type BranchFactsInput = {
  branch: string; ahead: number; lastCommit: CommitStamp;
  row: RowOfBranch | null;
  timeline?: TimelineEvent[];
};

/** The branch as read, for working out its owner: the row its name gives, or `null` or `undefined` when none was read. */
export type OwnerInput = {
  branch: string;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the report passes null for a row it did not find (branch-inventory-report.ts), and the reader's test passes undefined to cover its tolerance of it
  row: RowOfBranch | null | undefined;
  timeline?: TimelineEvent[];
};

/** Where an owner's name came from: a label on the row, the row's claim history, a retired role's prefix, or nowhere. */
export type OwnerSource = "row-label" | "claim-history" | "retired-role" | "unknown";

/** The owner of a branch, if one can be named, and where that answer came from. */
export type BranchOwner = { owner: string | null; source: OwnerSource; };
