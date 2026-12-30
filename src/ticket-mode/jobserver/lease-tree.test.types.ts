/** What a rig of the lease tree tests is for: the lease's run, and where the board keeps its state. */
export type RigOf = Readonly<{ unit: string | null; stateDirectory?: string }>;

/** A lease of a test: its run, and its scope when it has one. */
export type LeaseOf = Readonly<{ unit: string | null; scope: string | undefined }>;

/** What the metric and the `budget` tool say a lease uses. */
export type Said = Readonly<{ metric: number | undefined; tool: string }>;

/** The time of a rig's host, and the CPU time each scope of its slice has used. */
export type Clock = { now: number; ownUsec: number };
