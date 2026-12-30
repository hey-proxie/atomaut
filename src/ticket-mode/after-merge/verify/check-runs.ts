// @ts-check
/**
 * The runs the board starts for checks: their modes, the model and effort they run on, their time and try limits, and how many go at once.
 */
import type { CheckRecord } from "../checks.ts";

/** The model and effort a verifier run, and the migration pass, run on: a short, bounded job. */
export const VERIFIER_MODEL = "sonnet";

export const VERIFIER_EFFORT = "medium";

/** The time each kind of run has from its start: its own budget, not a ticket run's. A run over it is ended, and the check is tried again or failed. */
export const VERIFIER_LIMIT_MS = 60 * 60_000;

export const MIGRATION_LIMIT_MS = 60 * 60_000;

/** How many times a check is given to a verifier run, and how many times the migration pass is run for it, before the board settles it without the run. */
export const MAX_RUN_TRIES = 2;

/** Whether a check is parked on a capability and stays so: no runner has it, or one has it and the check has used all its tries (a run there that cannot run it either must not be queued for ever). PURE.
 * @param check the check to read
 */
export const isWaitingOnCapability = (check: CheckRecord): boolean => check.needs !== undefined && (check.needs.routedTo === undefined || (check.verifier?.tries ?? 0) >= MAX_RUN_TRIES);

/** The most verifier and migration runs the board has unfinished at once: they hold a worker slot each while they run. */
export const MAX_BOARD_CHECK_RUNS = 2;

/** The most checks one migration pass is given. */
export const MIGRATION_BATCH = 10;

/** The kinds of run the board starts for checks: a writer run with one of these modes. `here` runs a check for another ticket, asked by `check_here` (`check-here/`, HEY-580). */
export const CHECK_RUN_MODES: readonly string[] = ["verify", "migrate", "here"];

/**
 * Whether a writer run's mode is one of the board's check runs, which no person asked for and no page lists as a new-ticket request. PURE.
 * @param mode the writer run's mode
 */
export const isCheckRun = (mode: string): boolean => CHECK_RUN_MODES.includes(mode);
