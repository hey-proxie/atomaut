import type { contestedRun } from "./pool-contested-fixture.ts";

/** A contested run of the deciding tests, as the fixture builds it. */
export type ContestedRun = Awaited<ReturnType<typeof contestedRun>>;

/** Changes a contested run before the test goes on with it. */
export type ArrangeRun = (run: ContestedRun) => void;
