import type { Leftover, LeftoversFile } from "./sibling-results.types.ts";

/** A finished sibling's leftovers, as the tests save them. */
export type SavedSibling = Readonly<{ ticket: string; parent: string | null; at?: number; endedAt?: number; hasNoEnd?: true; leftovers: readonly Leftover[] }>;

/** What a test says of a sibling's file beside its ticket, its time and its places: the reason they all give, and that it says no end. */
export type SiblingGiven = Readonly<{ at: number; places: readonly string[]; reason?: string; hasNoEnd?: true }>;

/** What a test sets up before a planning run: what the siblings left in the state directory, and each ticket's parent. */
export type PlannedGiven = { save?: SaveLeft; parents?: Record<string, string> };

/** What a test reads of a row of the findings given. */
export type ShownRow = { key: string; siblings?: string[] };

/** Writes in a state directory what the siblings left. */
export type SaveLeft = (stateDirectory: string) => Promise<void> | void;

/** What a test reads of where a row of the findings given has its plan. */
export type PlanDirectoryRow = { planDir: string };

/** What `fixtures/saved-boards.json` holds of a board's saved files. */
export type SavedBoards = Readonly<{
  aiServer: Readonly<{ files: readonly Pick<LeftoversFile, "ticket" | "parent" | "at" | "shared">[] }>;
  /** The agents board's files cannot be copied: for each question its newest file's ticket, that file's time and its number of places, and how many files say when their ticket ended. */
  agents: Readonly<{ withEnd: number; questions: Readonly<Record<string, readonly [string, number, number]>> }>;
}>;
