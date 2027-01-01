/** The task tree to make: where its history is read from, its pre-work commit, its folder and the builder's branch. */
export type TreeRequest = Readonly<{ source: string; sha: string; folder: string; branch: string }>;
