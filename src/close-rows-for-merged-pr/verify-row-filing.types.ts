import type { BuildRow, VerifyEffects } from "../verify-row.types.ts";

/** Prints one line of the verify rows' report */
export type SayLine = (line: string) => void;

/** The pull request a closed row's verify row is filed for: its reference, merge instant and the row a `Closes: none` named as its own */
export type VerifyRowContext = { prNumber: string; mergedAt: string; leftover?: { number: number; reason: string; }; };

/** How the verify rows are read and filed: the row reader, the verify effects and where each line is said */
export type VerifyRowDependencies = { read: (rowNumber: number) => BuildRow | null; effects: VerifyEffects; say: SayLine; };

/** The build row a verify row is filed for, with the row's number and the pull request context */
export type BuildRowFiling = { build: BuildRow; rowNumber: number; context: VerifyRowContext; effects: VerifyEffects; };
