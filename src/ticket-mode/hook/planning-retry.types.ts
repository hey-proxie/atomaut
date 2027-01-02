/** A ticket's row of the findings given: its key the pull requests its blockers name, and the sibling leftovers its brief listed. */
export type GivenRow = { key: string; urls: readonly string[]; siblings?: readonly string[] };

/** The findings retry's mark: when it was written, and the pull requests each ticket's plan misses. */
export type RetriedMark = { at: number; missing: Record<string, string[]> };

/** The missing pull requests a findings retry names, by ticket key. */
export type MissingMark = { missing: object };
