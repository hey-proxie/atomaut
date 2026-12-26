/** The instance a claim runs for: whether it is a spare, and the rows it already holds. */
export type ClaimInstance = { spare: boolean; rows: number[] };

/** How a claim test sets up its session: whether the row is already its own. */
export type ClaimFakeOptions = { alreadyMine?: boolean };

/** The options of a claim command: the registry it reads and the rows the instance holds. */
export type ClaimCommandOptions = { registry?: Record<string, unknown> | null; held?: number[] };
