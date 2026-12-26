/** Who owns a pull request: the session or seat named for it, and the rung of `ownerOfPr`'s ladder that named it. */
export type PrOwner = { session: string; source: "label" | "closing-row" | "branch-row" | "branch-name" | "stamp" | "dependency-bot" | "owner-gone" | "automation-writer" | "chairman-author" | "ceo"; };
