import type { Leftover } from "./sibling-results.types.ts";

/** A finished sibling's leftovers, as the tests save them. */
export type SavedSibling = Readonly<{ ticket: string; parent: string | null; at?: number; leftovers: readonly Leftover[] }>;

/** What a test sets up before a planning run: what the siblings left in the state directory, and each ticket's parent. */
export type PlannedGiven = { save?: SaveLeft; parents?: Record<string, string> };

/** What a test reads of a row of the findings given. */
export type ShownRow = { key: string; siblings?: string[] };

/** Writes in a state directory what the siblings left. */
export type SaveLeft = (stateDirectory: string) => Promise<void> | void;

/** What a test reads of where a row of the findings given has its plan. */
export type PlanDirectoryRow = { planDir: string };
