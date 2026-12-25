/** The pull request a decision has to name: its address, its repository (`owner/name`) and its number. */
export type ClosingPull = Readonly<{ url: string; repository: string; number: number }>;
