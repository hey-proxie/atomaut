/** One declared outside-the-region path, and the reason the author gave for it. */
export type OutsideRegionDeclaration = { path: string; reason: string; };

/** The outside-region declarations a body makes, and the lines that did not parse. */
export type OutsideRegionDeclarations = { declared: OutsideRegionDeclaration[]; malformed: string[]; };

/** The inputs of standing a file against the region: the region, the declared paths, and the tree the region is for. */
export type RegionStandingInput = { region: readonly string[]; declared: readonly { path: string; }[]; treeKey?: string; };

/** The inputs of the region's refusal text: the rows, the files outside the region, the region, the base, and the malformed lines. */
export type RegionRefusalInput = { rows: string; outside: string[]; region: readonly string[]; base: string; malformed: string[]; };

/** The inputs of the region's pass line: the rows, the changed files, how each stands, and the base. */
export type RegionPassInput = { rows: string; changed: string[]; standing: string[]; base: string; };
