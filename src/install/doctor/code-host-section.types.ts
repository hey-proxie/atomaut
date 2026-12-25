/** A `gh` call a test records: its arguments, and the environment it ran with (`unknown` as the exec seam gives it). */
export type AskedGhCall = { args: readonly string[]; env: unknown };
