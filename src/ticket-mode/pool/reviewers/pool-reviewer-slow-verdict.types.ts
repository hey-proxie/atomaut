// @ts-check

import type { ReviewerRef, ReviewerSettled } from "../../../plugins/contracts/reviewer.types.ts";
import type { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";

/** The board's clock in a test, which the test moves on by hand, in milliseconds. */
export type TestClock = { ms: number };

/** A reviewer as a slow verdict test sees it: how it settles for a reviewer ref, and where that reviewer's verdict file is. */
export type SlowReviewGiven = Readonly<{ settled: (ref: ReviewerRef) => Promise<ReviewerSettled>; verdictFileOf: (ref: ReviewerRef) => string | null }>;

/** A step a test runs, which may answer anything. */
export type AnyAct = () => Promise<unknown>;

/** A seat in herdr, with the status it shows the reviewer's pane. */
export type SeatStatus = { status: string };

/** A run a test sweeps, and whose clock it advances by milliseconds. */
export type SweepRun = Readonly<{ sweep: () => Promise<string>; advance: (ms: number) => void }>;

/** The run a test posts a review from at the retry: the fake code host it reads, and the post. */
export type RetryRun = Readonly<{ host: ReturnType<typeof createFakeCodeHost>; post: () => void }>;

/** How a slow verdict test is set up: it is given the board's clock, and gives the reviewer it runs.
 */
export type SlowReviewScenario = (clock: TestClock) => SlowReviewGiven;
