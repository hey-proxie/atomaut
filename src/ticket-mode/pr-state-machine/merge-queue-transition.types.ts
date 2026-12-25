import type { QueueEvent } from "./merge-queue-types.types.ts";

/** The events a later step of the merge queue answers: a rerun of jobs, flakes written, the arm bot's answer or the hold. */
export type LaterEvent = Extract<QueueEvent, { on: "rerun-jobs" | "flakes-written" | "armed" | "held" }>;
