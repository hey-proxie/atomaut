import type { RunEvent } from "../../queue/run-log.ts";

/** The event the board logs when it stops a run's command: the log's own, without its time. */
export type CommandStoppedBody = Omit<Extract<RunEvent, { kind: "command-stopped" }>, "at">;
