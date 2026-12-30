/** A release that has gone through: where its decision stands, and what goes on holding the pull request. */
export type Ended = Readonly<{ heading: string; stillHeld: string | null }>;
