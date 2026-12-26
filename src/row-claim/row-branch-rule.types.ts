/** A branch of one row, with the head commit it points at. */
export type RowBranchHead = { branch: string; head: string; };

/** A branch of any row in a listing, with the head commit it points at and the row number its name ends with. */
export type RowBranchInListing = { branch: string; head: string; row: number; };
