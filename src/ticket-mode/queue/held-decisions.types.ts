/** A pull request that merged, and when the log saw it. */
export type SeenMerge = Readonly<{ url: string; at: number }>;

/** A held decision: the first line of what was added, why no round started, the merges since, and, for a run dismissed with a pull request open (`left`), that one and when. */
export type HeldDecision = Readonly<{ reason: string | null; why: string; atWork?: true; merges: readonly SeenMerge[]; left?: SeenMerge }>;

/** The held decision no event has ended (`open`), and those a queued run ended after a merge had passed them (`passed`). */
export type HeldDecisions = Readonly<{ open: HeldDecision | null; passed: readonly HeldDecision[] }>;
