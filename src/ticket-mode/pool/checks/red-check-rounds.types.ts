import type { World } from "../fixtures/run-setup-fixture.types.ts";
import type { readyRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";

/** Makes the run a red-check test watches, over the GitHub world it is given. */
export type RunMaker = (gh: World) => ReturnType<typeof readyRun>;
