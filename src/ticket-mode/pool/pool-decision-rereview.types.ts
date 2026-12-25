import type { standoffRun } from "./standoff/pool-standoff-fixture.ts";
export type Run = Awaited<ReturnType<typeof standoffRun>>;

/** A session's answer, given a minute into the test, to a ticket's question. */
export type TimedAnswer = Readonly<{ minute: number; key?: string; ask?: string; result?: string }>;
