/** Commits by sha with their parents, inserted parents first (which is the order `commitsBetween` answers in), and tags by the commit they name. */
export type MemoryHistory = { commits: Map<string, string[]>; tags: Map<string, string> };

/** `origin` is what a fetch brings, none for a clone with no `origin`; a `broken` clone answers no question at all. */
export type MemoryCloneState = MemoryHistory & { origin?: MemoryHistory; broken?: boolean; fetches: string[] };
