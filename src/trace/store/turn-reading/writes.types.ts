/**
 * The types of `writes.ts`.
 */

/** A write a `gh` command made to a row or a pull request: the noun it names, and its number. */
export type GhWrite = { noun: string; number: number; };

/** The rows and pull requests a turn wrote to, when it wrote to any. */
export type TouchedSubjects = { touchedRows?: number[]; touchedPrs?: number[]; };
