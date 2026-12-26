/** The body of a test that runs in a temporary reviewer bin folder, given that folder's path. */
export type TemporaryBinBody = (reviewerBin: string) => void;

/** One drift the host check finds in a unit: the unit it is in, and what is wrong with it. */
export interface HostUnitDrift { unit: string; problem: string }
