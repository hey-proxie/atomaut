/** A node of GitHub's answer as far as who wrote it goes. */
export type Authored = Partial<{ author: { login?: string; __typename?: string } | null }>;
