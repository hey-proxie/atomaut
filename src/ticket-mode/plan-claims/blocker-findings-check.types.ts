/** What a plan misses of the pull requests it was given: those it does not name, and whether it has the section at all. */
export type FindingsMiss = Readonly<{ missing: readonly string[]; noSection: boolean }>;

/** A ticket whose plan missed pull requests: its key, its plan's folder, the addresses it misses, and what it misses of its siblings' leftovers. */
export type MissedTicket = Readonly<{ key: string; planDir: string; missing: readonly string[]; siblings?: string }>;

/** The pull requests of each ticket a planning run was given the findings of, as `findings-given.json` holds them: the ticket, the folder its plan files go in, the addresses, and the places and sibling keys its brief listed of what finished siblings left (HEY-656). */
export type FindingsGiven = readonly Readonly<{ key: string; planDir: string; urls: readonly string[]; siblings?: readonly string[] }>[];

/** What the hook recorded when it asked for the one automatic retry (`findings-retried.json`): when, and the addresses each ticket was asked for. */
export type FindingsRetried = Readonly<{ at: number; missing: Readonly<Record<string, readonly string[]>> }>;

/** One row of `findings-given.json` as it is read, before it is checked: any field may be missing. */
export type GivenRowCandidate = Readonly<{ key?: unknown; planDir?: unknown; urls?: unknown; siblings?: unknown }>;

/** The `missing` field of `findings-retried.json` as it is read, before it is checked. */
export type RetriedFile = Readonly<{ missing?: Record<string, unknown> }>;
