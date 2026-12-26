
/** The brief's decisions a re-review left, as their text. */
export type BriefWithDecisions = { rereview?: { decisions?: readonly { text: string }[] } };

/** A pull request's reviews as a test reads them: the reviews, and the view of them. */
export type PullReviews = { reviews: unknown; view?: unknown };

/** The fixture of a test that answers a session: its settings. */
export type SessionFixture = { settings: { stateDir: string } };

/** An answer a session gives a minute into the test, to a ticket's question. */
export type SessionAnswer = Readonly<{ minute: number; key?: string }>;

/** The pool's two sweeps a test runs later: the new heads' review and the feedback watch. */
export type PoolSweeps = { reviewNewHeads: () => Promise<unknown>; watchFeedback: () => Promise<unknown> };
