import type { QueueStep } from "./pr-state-machine.ts";

/** Why the merge group behind a removal failed. */
export type Cause = "code" | "infrastructure";

/** A step of the queue machine that asks the code host for something, not one that answers. */
export type QueueActionStep = Exclude<QueueStep, { do: "answer" }>;
