import type { RunEvent } from "../../../../src/ticket-mode/queue/run-log.ts";

/** The re-review event of a run's log, which names its verdict. */
export type RereviewEvent = Extract<RunEvent, Readonly<{ kind: "rereview" }>>;
