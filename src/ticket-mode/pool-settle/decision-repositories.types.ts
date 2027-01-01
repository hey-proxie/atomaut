/** The repositories that kept decisions, and when that was read. */
export type ReadRepositories = Readonly<{ at: number; repositories: ReadonlySet<string> }>;
