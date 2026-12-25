/** The size of a Region: the files it names (a directory counts as more), and the repositories its entries are keyed to. */
export type RegionFootprint = { files: number; repositories: number };
