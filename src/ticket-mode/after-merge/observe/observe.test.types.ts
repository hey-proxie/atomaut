// @ts-check
import type { RunEvent } from "../../queue/run-log.ts";

/** A run-log event that says a worker was woken. */
export type WakeRunEvent = Extract<RunEvent, { kind: "wake" }>;
