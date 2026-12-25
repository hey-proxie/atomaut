/** One commit after an approval, with the parents the code host reports for it. */
export type CommitSinceApproval = { sha: string; parents: string[]; };
