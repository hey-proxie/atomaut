import type { RunEvent } from "../queue/run-log.ts";

/** The `started` event of a run, as the run's timeline holds it. */
export type StartedRunEvent = Extract<RunEvent, { kind: "started" }>;
