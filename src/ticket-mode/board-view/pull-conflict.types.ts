/** An open pull request that conflicts with its base: its address and the branch it merges into, or null when the host did not say. */
export type ConflictingPull = Readonly<{ url: string; base: string | null }>;
