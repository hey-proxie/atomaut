// @ts-check
/**
 * What a doctor row is, and how one is made.
 */

import type { Repair } from "../../../plugins/manifest.ts";
import { needsFix } from "../doctor-repair.ts";

/**
 * One row of the report. `section` heads the rows of one atomaut plugin (A11-163): consecutive rows with the same section are printed under it, indented, so each plugin has a
 * section of its own. A row with no section is a machine check. A `warning` row (A11-184) is `ok`, so the exit code and every reader of `ok` are unchanged; the report prints it as `WARN`
 * with its fix, for something to do at a person's moment that is not broken. A failing or warning row may carry its fix as a `repair` (A11-500), which `doctor --fix` and the update run, unless it names an item of the
 * escalation list. `at` is when the latest thing that failed a row ended, for a row that looks back over time (HEY-28). A row leaves this process only as `{ name, ok, detail }` or with its repair dropped (`host-doctor.ts`, `plugins-api.ts`).
 */
export type Check = Readonly<{ name: string; ok: boolean; detail: string; fix: string | null; section?: string; warning?: true; repair?: Repair; at?: number }>;

export const ok = (name: string, detail: string): Check => ({ name, ok: true, detail, fix: null });
export const failed = (name: string, detail: string, fix: string): Check => ({ name, ok: false, detail, fix });

/** `check` with `repair` attached, when it failed or warns and there is a repair (A11-500). A passing row carries none. */
export const withRepair = (check: Check, repair: Repair | undefined): Check => (repair === undefined || !needsFix(check) ? check : { ...check, repair });

/**
 * A row that passes and is printed as `WARN` with its fix.
 * @param name the check's name
 * @param detail what the check found
 * @param fix what a person should do about it
 */
export const warned = (name: string, detail: string, fix: string): Check => ({ name, ok: true, detail, fix, warning: true });

/**
 * The row for what a rate limit left unchecked (HEY-75): a warning, since nothing was found wrong.
 * @param name the check's name
 * @param why the rate limit, as `rate limited, retry after <time>`
 */
export const rateLimitedRow = (name: string, why: string): Check => warned(name, `could not check: ${why}`, "run `atomaut doctor` again after that time");
