/** A pull request's head and the reviews GitHub reports on it, each with its state and the commit it was posted at. */
export type ReviewedPull = { headRefOid: string; reviews: { state: string; commit: { oid: string } }[] };
