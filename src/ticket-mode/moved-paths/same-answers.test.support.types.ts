import type { History } from "./find.types.ts";

/** One comparison of the two reads: the repository's folder, the time since which a removal counts, the history the board's read keeps, and the paths asked about. */
export type Compared = Readonly<{ root: string; since?: number; history?: History; asked?: readonly string[] }>;
