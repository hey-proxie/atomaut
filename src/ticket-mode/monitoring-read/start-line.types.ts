import type { FailedUnit, RepeatedError } from "../failure-alerts/errors.types.ts";

/** The door's address, the time the hour ends at, and what the line is said with when not the board's log. */
export type StartLineInput = Readonly<{ address: string; now: number; say?: (line: string) => void }>;

/** The door's errors answer, as far as the line reads it. */
export type StoreHour = Readonly<{ since: number; until: number; failedUnits: readonly FailedUnit[]; errors: readonly RepeatedError[]; hidden: number }>;
