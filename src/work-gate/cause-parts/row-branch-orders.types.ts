/** One branch on `origin` that carries a row's number, with the row it names and its head sha. */
export type RowBranch = { branch: string; head: string; row: number; };

/** One branch on `origin` and its head sha. */
export type BranchHead = { branch: string; head: string; };

/** A branch on `origin` that a row's branches were replaced by, and the open pull requests on it. */
export type ReplaceableBranch = { branch: string; head: string; prs: number[]; };

/** An open pull request as the tick read it: its number, its head branch and its labels. */
export type OpenPrListing = { number: number; headRefName?: string; labels?: any[]; };

/** A branch's pull request in the closed-or-open listing: its branch, number and state. */
export type BranchPr = { branch: string; number: number; state: string; };

/** The open pull request, if any, that one of a row's pushed branches is on. */
export type OpenPrOnBranch = { number: number; branch: string; holder: string | null; };

/** The options of `rowBranchOrders`, by name; each field is optional. */
export type RowBranchOptions = {
  rowBranches?: RowBranch[] | null; openPrs?: OpenPrListing[]; branchPrs?: BranchPr[] | null;
};

/** The order that tells a row's owner that its branch is already on `origin`. */
export type RowBranchOrder = {
  session: string; cause: string; subject: string; discriminator: string;
  prompt: string; causeKey: string;
};

/** The branch index the orders are made from: the branches by row, and the replaceable ones by row. */
export type UnshippedIndex = {
  byRow: Map<number, BranchHead[]>;
  replaceable: Map<number, ReplaceableBranch[]>;
};

/** The inputs of one unshipped order or its prompt: the row, its pushed branches and the open pull request on them. */
export type UnshippedOrderInput = { row: any; pushed: BranchHead[]; openPr: OpenPrOnBranch | null; };

/** The inputs of `openPrSentence`, by name. */
export type OpenPrSentenceInput = { row: any; openPr: OpenPrOnBranch; };
