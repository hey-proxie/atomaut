import type { RunEvent } from "../../api/types.ts";

/** The part of the queue that carries a run's event log, when the instance sends one. */
export type RunLogHolder = Readonly<{ runLog?: Readonly<Record<string, readonly RunEvent[]>> }>;
