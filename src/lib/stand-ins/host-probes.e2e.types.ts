/** What git ended with and printed. */
export type GitSaid = { status: number; stdout: string };

/** What `execFileSync` throws where git ends badly. */
export type GitEnded = { status: number };
