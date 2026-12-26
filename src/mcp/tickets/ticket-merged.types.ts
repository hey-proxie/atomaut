import type { RunEvent } from "../../ticket-mode/queue/run-log.ts";

/** A run's event that a pull request was merged, as the run log holds it. */
export type MergedEvent = Extract<RunEvent, { kind: "merged" }>;

/** A run that stopped, with its outcome and the reviews it was given. */
export type StoppedRun = Readonly<{ outcome: Record<string, unknown>; review: Record<string, string>[] }>;
