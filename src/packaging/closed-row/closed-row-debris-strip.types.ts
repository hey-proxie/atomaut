/** A closed row still carrying a claim, as the strip reads it: `repo` names a tracker other than the home one. */
export type ClosedRow = { number: number; labels: ({ name?: string } | string)[]; closedAt?: string; repo?: string };

/** What the code host was asked to take off a row: the repository it is in, the row, and the labels. */
export type StripRequest = { repo: string; number: number; labels: string[] };

/** The settings of the fake code host that holds the closed rows. */
export type HoldingOptions = { refuse?: number; trackers?: string[]; aim?: boolean };
