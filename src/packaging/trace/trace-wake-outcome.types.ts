import type { sendsOfLogs } from "../../trace/store.ts";

/** The settings of one `gh` call in a fixture: the command it ran, and its exit code (0 unless given). */
export type WakeGhCallOptions = { command: string; exit?: number; };

/** The settings of one `wakeOutcomes` read in a fixture: the sends, whether an hour is readable, and the clock. */
export type WakeOutcomeOptions = { sends?: ReturnType<typeof sendsOfLogs>; readable?: (from: number, to: number) => boolean; now?: number; };
