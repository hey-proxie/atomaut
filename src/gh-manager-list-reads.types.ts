/** How a test's fake host is set up: whose account it is and how much of the pool is used. */
export type HostOptions = { who?: "manager" | "worker" | "gate"; used?: number; };

/** One spent call's line: how long before now it was made, its points, and the session that made it. */
export type SpentInput = { minutesAgo: number; points: number; session?: string; };
