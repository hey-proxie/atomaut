import type { followBoard } from "../followed-pulls/fixture.ts";

/** A test's run of one pull request: the board it drives over the code host's fakes. */
export type BoardRun = Awaited<ReturnType<typeof followBoard>>;

/** A review of a pull request, as a test posts it on the code host's fake. */
export type PullReview = BoardRun["pull"]["reviews"][number];

/** What a test's pushed pull request is given: reviews besides the approval, and the merge record it is in. */
export type PushedOptions = Readonly<{ reviews?: PullReview[]; record?: NonNullable<BoardRun["pull"]["record"]> }>;
