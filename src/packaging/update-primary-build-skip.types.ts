/** The steps of one test, given the root of the primary checkout they run in. */
export type PrimaryBody = (root: string) => void;

/** The options a primary checkout is made with: whether the built package's output is written. */
export type DistributionOptions = { dist?: boolean };
