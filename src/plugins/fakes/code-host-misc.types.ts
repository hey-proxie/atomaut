/** The pull request a closed row's closing event names, as the audit reads it. */
export type FakeClosingPull = { number: number; headRefName: string; merged: boolean; createdAt: string; labels: string[] };

/** What the audit and the clock read of the world beyond its rows and the gate's label history. */
export type FakeMisc = {
  /** Why a closed row closed (`COMPLETED`, `NOT_PLANNED`), by number; absent is a row whose listing carries none. */
  stateReasons: Map<number, string>;
  /** The pull request that closed a row, by number; `null` or absent is a row no pull request closed. */
  closingPulls: Map<number, FakeClosingPull | null>;
};

/** The facts of a pull request that tell its state: whether it merged, and when it closed (`null` while it is open). */
export type PullStateFacts = { merged: boolean; closedAt?: string | null };

/** A listed item of the REST listing, as a test reads the number it carries. */
export type NumberedListing = { number: number };
