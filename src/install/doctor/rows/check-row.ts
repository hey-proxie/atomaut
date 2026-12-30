// @ts-check
/**
 * What a doctor row is, and how one is made.
 */

import type { Repair } from "../../../plugins/manifest/doctor.types.ts";
import { isFixNeeded } from "../doctor-repair.ts";
import type { Check } from "./check-row.types.ts";

export const ok = (name: string, detail: string): Check => ({ name, ok: true, detail, fix: null });
export const failed = (name: string, detail: string, fix: string): Check => ({ name, ok: false, detail, fix });

/** `check` with `repair` attached, when it failed or warns and there is a repair (A11-500). A passing row carries none. */
export const withRepair = (check: Check, repair: Repair | undefined): Check => (repair === undefined || !isFixNeeded(check) ? check : { ...check, repair });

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
