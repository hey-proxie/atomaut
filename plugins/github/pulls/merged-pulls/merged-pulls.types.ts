/** A repository that cannot be read, and what `gh` does for it. */
export type UnreadCase = { name: string; repository: string; answer: () => Promise<string> };
