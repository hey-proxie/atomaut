/** A GitHub pull request's address, split into its owner, its repository and its number. */
export type PullAddress = Readonly<{ owner: string; repo: string; number: string }>;
