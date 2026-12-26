import type { RunEvent } from "../../../src/ticket-mode/queue/run-log.ts";
import type { Failure } from "../fixtures.types.ts";

/** A run as the queue sends it: the board's functions read these fields, so the page's words are the backend's own, which the shell's stand-in of bare phases cannot show. */
export type RunFields = Readonly<Record<string, unknown>>;

/** What the stand holds under each board's key: the run the page opens, and the other runs on the queue. */
export type StateRuns = Readonly<{ key: string; runs: readonly RunFields[] }>;

/** The fields a run is built from: its ticket key, title and repositories, and how long before now it started. */
export type RunSeed = Readonly<{ key: string; title: string; startedAgo?: number; repos?: readonly string[] }> & RunFields;

/** The fields a finished run is built from: a run seed and how many minutes after it started it finished. */
export type FinishedRunSeed = RunSeed & Readonly<{ tookMinutes?: number }>;

/** The events a run's log holds, made from the run's own times. */
export type LogOfRun = (run: RunFields) => readonly RunEvent[];

/** The ticket of a run, as far as its key goes. */
export type TicketRef = { key: string };

/** The options of `detailStand`: the runs the instance holds, the terminal the machine names, the answer to a pressed verb, and the queue's failure. */
export type DetailStandOptions = Readonly<{ runs?: readonly RunFields[]; terminal?: string | null; post?: (path: string, body: unknown) => unknown; queueFails?: Failure }>;
