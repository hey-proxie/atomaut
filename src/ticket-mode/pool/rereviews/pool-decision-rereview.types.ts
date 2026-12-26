import type { standoffRun } from "../standoff/pool-standoff-fixture.ts";
/** A session's answer, given a minute into the test, to a ticket's question. */
export type TimedAnswer = Readonly<{ minute: number; key?: string; ask?: string; result?: string }>;

/** What the standoff fixture makes of a run for a re-review test: the run it is handed and reads. */
export type StandoffRunMade = Awaited<ReturnType<typeof standoffRun>>;
