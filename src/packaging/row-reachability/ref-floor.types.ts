/** The listing a remote-branch count reads, and the one it takes by default. */
export type RemoteRefsGiven = { run?: () => string };

/** The counts a reference population is judged by: the branches available, and the refs the search read. */
export type RefPopulationCounts = { available: number; examined: number | undefined };
