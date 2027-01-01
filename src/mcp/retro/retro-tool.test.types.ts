import type { Route } from "../board/fake-board.test.support.types.ts";

/** The routes of the fake board a test answers with. */
export type Routes = Readonly<Record<string, Route>>;

/** What the tests read of a `detail` answer that was cut to its cap. */
export type CutAnswer = Readonly<{ scorecard: { figures: unknown[] }; omitted: object }>;
