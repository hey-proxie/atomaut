import type { Check } from "./rows/check-row.types.ts";
import type { RepairContext } from "./doctor-repair.types.ts";

/** What a repair run on a machine gives back: the calls it made, and the lines it said. */
export type RepairedOnRun = { calls: string[]; lines: string[] };

/** The options a repair run takes beside the machine's readings: the host file's text, whether a run is live, and the context. */
export type RepairedOnOptions = { host?: string; runsLive?: boolean; context?: RepairContext };

/** What a clone repair run gives back: its calls and lines, the repositories the code host was asked about, and the doctor's row. */
export type CloneAnswerRun = { calls: string[]; lines: string[]; asked: string[]; row: Check };

/** One `edit host` call the test reads back: the path it edits and the value it sets. */
export type HostEdit = { path: string[]; value: string[] };
