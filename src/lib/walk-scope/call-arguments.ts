/** What the walk-scope observer asks of the values a wrapped built-in was called with. PURE. */
import type { CommandOptions, ObservedFunction } from "../walk-scope.types.ts";

/** Whether `value` is a function, so one the observer can wrap. */
export const isFunction = (value: unknown): value is ObservedFunction => typeof value === "function";

/** `value` as the options of a call, or undefined where the argument in their place is none: a callback, or nothing. */
export const optionsOf = (value: unknown): CommandOptions | undefined => (isOptions(value) ? value : undefined);

const isOptions = (value: unknown): value is CommandOptions => typeof value === "object" && value !== null;

/**
 * Whether `path` is a `file:` URL or a string naming one: either reads as a path through `fileURLToPath`.
 * @param path the target as it arrived
 * @returns whether the target is a file URL
 */
export function isFileUrl(path: unknown): path is string | URL {
  return path instanceof URL || (typeof path === "string" && path.startsWith("file:"));
}
