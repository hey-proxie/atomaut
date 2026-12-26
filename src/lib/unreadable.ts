/** The two ways between a read that gives `null` when it fails and a fact that names the failure. */
import type { Unreadable } from "./unreadable.types.ts";

/**
 * Whether `fact` is a read that failed.
 * @param fact what was read, or the failure
 */
export const isUnreadable = (fact: unknown): fact is Unreadable => typeof fact === "object" && fact !== null && "unreadable" in fact;

/**
 * The fact a read gives: what it read, or the failure by name.
 * @param read what was read, `null` when the read failed
 * @param why what could not be read, in words
 */
export const factOf = <T>(read: T | null, why: string): T | Unreadable => (read === null ? { unreadable: why } : read);

/**
 * What `fact` read, or `null` when the read failed, for a reading that says the failure in its own words.
 * @param fact what was read, or the failure
 */
export const readOrNull = <T>(fact: T | Unreadable): T | null => (isUnreadable(fact) ? null : fact);
