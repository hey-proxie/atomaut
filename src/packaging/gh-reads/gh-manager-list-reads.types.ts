/** How a test's fake host is set up: whose account it is and how much of the pool is used. */
export type HostOptions = { who?: "manager" | "worker" | "gate"; used?: number; };
