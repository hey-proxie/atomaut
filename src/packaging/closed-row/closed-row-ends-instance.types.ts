/** The switches of one performer run: whether the holder is a spare, and whether herdr refuses the interrupt. */
export type PerformerOptions = { spare?: boolean; interruptFails?: boolean };

/** One spare-ledger line a release writes: the role it is for, and the release reason, when there is one. */
export type SpareCycle = { role: string; released?: string };

/** A row a listed worker's fixture holds in the fake code host: its state, labels, and the pull requests that cross-reference it. */
export type IssueFixture = { number: number; state: string; labels: string[]; pulls?: { number: number; head: string; }[] };
