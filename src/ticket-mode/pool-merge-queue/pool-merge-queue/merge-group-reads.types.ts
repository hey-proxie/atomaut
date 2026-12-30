// @ts-check
import type { QueueStep } from "../../pr-state-machine/merge-queue-types.types.ts";
import type { RunRead } from "../../queue-returns/queue-returns.types.ts";

/** The step that reads why a pull request was removed from the queue, with the run when it was read already (`read`). */
export type ReadFailureStep = Pick<Extract<QueueStep, { do: "read-failure" }>, "removal" | "count" | "prior"> & Readonly<{ read?: RunRead }>;

/** A workflow run asked for: its repository and id. */
export type RunAsked = Readonly<{ repository: string; id: number }>;
