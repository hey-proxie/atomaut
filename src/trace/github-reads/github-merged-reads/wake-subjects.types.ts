/**
 * The types of `wake-subjects.ts`.
 */

/** A row, or a pull request of the primary repository (`repo` null) or of a keyed one (its short name). */
export type Named = { number: number; isPull: boolean; repo: string | null; };
