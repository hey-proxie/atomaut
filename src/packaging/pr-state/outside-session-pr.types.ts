/** An order `decide` gives: the session it is addressed to, the cause, the subject it concerns and the key that names the cause. */
export type Order = { session: string; cause: string; subject?: string; causeKey: string };

/** A pull request as a test builds it: the fields `decide` reads, free-form for each case. */
export type PullRequestFixture = Record<string, unknown>;

/** The switch that turns the outside-session pull request rule on or off for one `decide` call. */
export type OutsideSessionPrSwitch = { outsideSessionPr: boolean };
