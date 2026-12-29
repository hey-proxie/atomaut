// @ts-check
import type { QueueStep } from "../../pr-state-machine/merge-queue-types.types.ts";
import type { RunRead } from "../../queue-returns/queue-returns.types.ts";

/** The step that reads the jobs of a failed run. */
export type ReadJobsStep = Extract<QueueStep, { do: "read-jobs" }>;

/** The step that writes the flakes of a rerun that passed. */
export type FlakesStep = Extract<QueueStep, { do: "record-flakes" }>;

/** The address of a pull request and the flakes step the queue asks the board to write for it. */
export type FlakesInput = { url: string; step: FlakesStep };

/** The run of a step's removal, when it was read already. */
export type WithRunRead = Readonly<{ read?: RunRead }>;
