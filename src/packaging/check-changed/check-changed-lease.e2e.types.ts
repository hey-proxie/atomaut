/** A `check:changed` of a fixture checkout: whether there is a board, and the variables set over a ticket run's. */
export type Checking = Readonly<{ isBoard?: boolean; environment?: NodeJS.ProcessEnv }>;

/** What the `rstest` stub was given. */
export type Seen = Readonly<{ argv: string[]; jobs?: string; run?: string; group: number }>;
